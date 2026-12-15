import { createHash, randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import request from 'supertest';
import {
  DEFAULT_PROJECT_COVER,
  DEFAULT_PROJECT_ICON,
  DEFAULT_PROJECT_ICON_COLOR,
} from '@repo/contracts';
import { mintAgentPatSecret } from '../src/aiAgents/agentPatSecrets.js';
import {
  PatAuthService,
  patRateLimitedError,
} from '../src/aiAgents/patAuth.service.js';
import { PatRedisShieldService } from '../src/aiAgents/patRedisShield.service.js';
import { PatAuthRepository } from '../src/aiAgents/repositories/patAuth.repository.js';
import { SystemClock } from '../src/auth/clock.js';
import { ProjectAccessResolver } from '../src/projects/access/projectAccessResolver.js';
import { REDIS_CLIENT } from '../src/redis/redis.module.js';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  signInCookie,
} from './helpers/e2eUsers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface SeededPat {
  ownerId: string;
  ownerEmail: string;
  agentId: string;
  patId: string;
  rawToken: string;
  tokenHash: string;
  tokenPrefix: string;
}

describe('PAT Redis shield: cache eviction, rate limit and heartbeat (TC02–TC05)', () => {
  let e2e: E2eApp;
  let patAuth: PatAuthService;
  let shield: PatRedisShieldService;
  let redis: Redis;
  let resolver: ProjectAccessResolver;

  beforeAll(async () => {
    e2e = await createE2eApp();
    patAuth = e2e.app.get(PatAuthService);
    shield = e2e.app.get(PatRedisShieldService);
    redis = e2e.app.get<Redis>(REDIS_CLIENT);
    resolver = e2e.app.get(ProjectAccessResolver);
  });

  beforeEach(async () => {
    await e2e.reset();
  });

  afterAll(async () => {
    await e2e.app.close();
  });

  const http = () => request(e2e.app.getHttpServer());

  async function seedPatFor(params: {
    ownerId: string;
    agentId: string;
    revoked?: boolean;
  }): Promise<
    Pick<SeededPat, 'patId' | 'rawToken' | 'tokenHash' | 'tokenPrefix'>
  > {
    const secret = mintAgentPatSecret();
    const expiresAt = new Date(Date.now() + 30 * DAY_MS);
    const rows = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO personal_access_tokens
         (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at, revoked_at, revoked_by_id, revoke_reason)
       VALUES ($1, $2, 'Shield key', $3, $4, $5, now(), $6, $7, $8)
       RETURNING id`,
      [
        params.agentId,
        params.ownerId,
        secret.tokenPrefix,
        secret.tokenHash,
        expiresAt,
        params.revoked ? new Date() : null,
        params.revoked ? params.ownerId : null,
        params.revoked ? 'owner_revoked' : null,
      ],
    );
    return {
      patId: rows[0]!.id,
      rawToken: secret.rawToken,
      tokenHash: secret.tokenHash,
      tokenPrefix: secret.tokenPrefix,
    };
  }

  async function seedOwnerAgentPat(
    opts: {
      ownerEmail?: string;
      ownerIsSuperuser?: boolean;
      handle?: string;
      revoked?: boolean;
    } = {},
  ): Promise<SeededPat> {
    const tag = randomUUID().slice(0, 8);
    const ownerEmail = opts.ownerEmail ?? `shield-owner-${tag}@openplany.dev`;
    const ownerId = await createUser(e2e, ownerEmail, {
      is_superuser: opts.ownerIsSuperuser ?? false,
    });
    const handle = opts.handle ?? `shield.agent-${tag}`;
    const agentId = await createUser(e2e, null, {
      is_bot: true,
      owner_user_id: ownerId,
      username: handle,
    });
    const pat = await seedPatFor({
      ownerId,
      agentId,
      revoked: opts.revoked ?? false,
    });
    return { ownerId, ownerEmail, agentId, ...pat };
  }

  async function createWorkspaceAndProject(ownerCookie: string) {
    const slug = `shield-ws-${randomUUID().slice(0, 8)}`;
    const identifier = `S${Math.floor(Math.random() * 9000 + 1000)}`;
    const wsRes = await http()
      .post('/api/workspaces')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({
        name: `Shield WS ${slug}`,
        slug,
        organizationSize: '2-10',
      })
      .expect(201);
    const projRes = await http()
      .post(`/api/workspaces/${slug}/projects`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Shield Project',
        identifier,
        description: '',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    return {
      workspaceId: wsRes.body.id as string,
      slug,
      projectId: projRes.body.project.id as string,
      identifier,
    };
  }

  function authKey(tokenHash: string): string {
    return `e2e:pat:auth:${tokenHash}`;
  }

  it('TC02: owner PAT revoke evicts pat:auth, pat:tripped and pat:last_trip at 0ms and the next request is rejected', async () => {
    const seeded = await seedOwnerAgentPat();
    const first = await patAuth.authenticate(seeded.rawToken, {
      requestId: 'req-tc02-a',
    });
    expect(first).toMatchObject({ kind: 'ok' });

    const authKeyName = authKey(seeded.tokenHash);
    const cachedRaw = await redis.get(authKeyName);
    expect(cachedRaw).not.toBeNull();
    const cached = JSON.parse(cachedRaw!) as Record<string, unknown>;
    expect(Object.keys(cached).sort()).toEqual([
      'agentHandle',
      'agentUserId',
      'expiresAtMs',
      'ownerUserId',
      'patId',
    ]);
    expect(cached).toMatchObject({
      patId: seeded.patId,
      agentUserId: seeded.agentId,
      ownerUserId: seeded.ownerId,
      agentHandle: expect.stringContaining('shield.agent-'),
    });
    const ttl = await redis.ttl(authKeyName);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300);
    const agentIdx = `e2e:pat:idx:agent:${seeded.agentId}`;
    const ownerIdx = `e2e:pat:idx:owner:${seeded.ownerId}`;
    expect(await redis.sismember(agentIdx, seeded.tokenHash)).toBe(1);
    expect(await redis.sismember(agentIdx, seeded.patId)).toBe(1);
    expect(await redis.sismember(ownerIdx, seeded.tokenHash)).toBe(1);
    expect(await redis.sismember(ownerIdx, seeded.patId)).toBe(1);

    await redis.set(`e2e:pat:tripped:${seeded.patId}`, '1', 'EX', 60);
    await redis.set(
      `e2e:pat:last_trip:${seeded.patId}`,
      JSON.stringify({ patId: seeded.patId }),
      'EX',
      86_400,
    );

    const ownerCookie = await signInCookie(e2e, seeded.ownerEmail);
    await http()
      .post(
        `/api/users/me/ai-agents/${seeded.agentId}/tokens/${seeded.patId}/revoke`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    // 0ms synchronous eviction: no wait, immediately after the response.
    expect(await redis.get(authKeyName)).toBeNull();
    expect(await redis.get(`e2e:pat:tripped:${seeded.patId}`)).toBeNull();
    expect(await redis.get(`e2e:pat:last_trip:${seeded.patId}`)).toBeNull();
    expect(await redis.sismember(agentIdx, seeded.tokenHash)).toBe(0);
    expect(await redis.sismember(ownerIdx, seeded.tokenHash)).toBe(0);

    expect(
      await patAuth.authenticate(seeded.rawToken, { requestId: 'req-tc02-a2' }),
    ).toEqual({ kind: 'invalid' });
  });

  it('TC02: admin emergency revoke and admin deactivation evict cached PATs at 0ms (including an already paused agent)', async () => {
    const seeded = await seedOwnerAgentPat();
    await patAuth.authenticate(seeded.rawToken);
    await redis.set(`e2e:pat:tripped:${seeded.patId}`, '1', 'EX', 60);
    await redis.set(`e2e:pat:last_trip:${seeded.patId}`, '{}', 'EX', 86_400);

    const adminEmail = `shield-admin-${randomUUID().slice(0, 8)}@openplany.dev`;
    await createUser(e2e, adminEmail, { is_superuser: true });
    const adminCookie = await signInCookie(e2e, adminEmail);

    await http()
      .post(`/api/admin/ai-agents/tokens/${seeded.patId}/revoke`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    expect(await redis.get(authKey(seeded.tokenHash))).toBeNull();
    expect(await redis.get(`e2e:pat:tripped:${seeded.patId}`)).toBeNull();
    expect(await redis.get(`e2e:pat:last_trip:${seeded.patId}`)).toBeNull();
    expect(await patAuth.authenticate(seeded.rawToken)).toEqual({
      kind: 'invalid',
    });

    // Agent deactivation by an Instance admin
    const second = await seedOwnerAgentPat();
    await patAuth.authenticate(second.rawToken);
    await redis.set(`e2e:pat:tripped:${second.patId}`, '1', 'EX', 60);
    await redis.set(`e2e:pat:last_trip:${second.patId}`, '{}', 'EX', 86_400);

    await http()
      .patch(`/api/admin/ai-agents/${second.agentId}/status`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);

    expect(await redis.get(authKey(second.tokenHash))).toBeNull();
    expect(await redis.get(`e2e:pat:tripped:${second.patId}`)).toBeNull();
    expect(await redis.get(`e2e:pat:last_trip:${second.patId}`)).toBeNull();
    expect(await patAuth.authenticate(second.rawToken)).toEqual({
      kind: 'invalid',
    });

    // Deactivating an already-paused agent still evicts any lingering keys
    await redis.set(
      authKey(second.tokenHash),
      JSON.stringify({
        patId: second.patId,
        agentUserId: second.agentId,
        agentHandle: 'shield.agent-x',
        ownerUserId: second.ownerId,
        expiresAtMs: Date.now() + 60_000,
      }),
      'EX',
      300,
    );
    await redis.sadd(
      `e2e:pat:idx:agent:${second.agentId}`,
      second.tokenHash,
      second.patId,
    );
    await redis.set(`e2e:pat:tripped:${second.patId}`, '1', 'EX', 60);
    await http()
      .patch(`/api/admin/ai-agents/${second.agentId}/status`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);
    expect(await redis.get(authKey(second.tokenHash))).toBeNull();
    expect(await redis.get(`e2e:pat:tripped:${second.patId}`)).toBeNull();

    // Owner pause evicts as well
    const third = await seedOwnerAgentPat();
    await patAuth.authenticate(third.rawToken);
    const ownerCookie = await signInCookie(e2e, third.ownerEmail);
    await http()
      .patch(`/api/users/me/ai-agents/${third.agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);
    expect(await redis.get(authKey(third.tokenHash))).toBeNull();
    expect(await patAuth.authenticate(third.rawToken)).toEqual({
      kind: 'invalid',
    });
  });

  it('TC02: project scope change/block and workspace owner demotion evict cached PATs at 0ms', async () => {
    const owner = await seedOwnerAgentPat({
      ownerIsSuperuser: true,
      handle: 'shield.owner-1',
    });
    const ownerCookie = await signInCookie(e2e, owner.ownerEmail);
    const { workspaceId, slug, projectId, identifier } =
      await createWorkspaceAndProject(ownerCookie);

    const agentRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'scope.coder-1', displayName: 'Scope Coder' })
      .expect(201);
    const agentId = agentRes.body.id as string;
    const pat = await seedPatFor({ ownerId: owner.ownerId, agentId });

    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    expect(await patAuth.authenticate(pat.rawToken)).toMatchObject({
      kind: 'ok',
    });
    expect(await redis.get(authKey(pat.tokenHash))).not.toBeNull();

    // Scope role change evicts the agent's cached PATs.
    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'viewer' })
      .expect(200);
    expect(await redis.get(authKey(pat.tokenHash))).toBeNull();

    // Repopulate, then Project Admin blocks the scope.
    expect(await patAuth.authenticate(pat.rawToken)).toMatchObject({
      kind: 'ok',
    });
    expect(await redis.get(authKey(pat.tokenHash))).not.toBeNull();
    await http()
      .post(
        `/api/workspaces/${slug}/projects/${identifier}/ai-agents/${agentId}/block`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .expect(200);
    expect(await redis.get(authKey(pat.tokenHash))).toBeNull();
    const lookup = await resolver.forIdentifier({
      workspaceId,
      userId: owner.ownerId,
      workspaceRole: 'admin',
      agentUserId: agentId,
      identifier,
    });
    expect(lookup.kind).toBe('forbidden');

    // Workspace role demotion runs revokeAgentScopesForOwner and evicts owner PATs.
    const targetEmail = `shield-demote-${randomUUID().slice(0, 8)}@openplany.dev`;
    const targetId = await createUser(e2e, targetEmail);
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'admin', true, now(), now(), now())`,
      [workspaceId, targetId],
    );
    const targetCookie = await signInCookie(e2e, targetEmail);
    const targetAgent = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', targetCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'demote.coder-1', displayName: 'Demote Coder' })
      .expect(201);
    const targetPat = await seedPatFor({
      ownerId: targetId,
      agentId: targetAgent.body.id as string,
    });
    expect(await patAuth.authenticate(targetPat.rawToken)).toMatchObject({
      kind: 'ok',
    });
    expect(await redis.get(authKey(targetPat.tokenHash))).not.toBeNull();

    await http()
      .patch(`/api/workspaces/${slug}/members/${targetId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'admin', role: 'member' })
      .expect(200);
    expect(await redis.get(authKey(targetPat.tokenHash))).toBeNull();
  });

  /**
   * Deterministically forces the eviction race (L11): the authenticate call
   * finishes its PostgreSQL read while the row is still valid, pauses before
   * writing the cache, `mutate` commits + evicts, then the verify resumes and
   * attempts the stale cache write.
   */
  async function runStaleVerifyRace(
    rawToken: string,
    label: string,
    mutate: () => Promise<void>,
  ): Promise<void> {
    const repository = e2e.app.get(PatAuthRepository);
    const originalFind = repository.findVerifiablePatByHash.bind(repository);
    let releaseVerify!: () => void;
    let markVerifyRead!: () => void;
    const verifyGate = new Promise<void>((resolve) => {
      releaseVerify = resolve;
    });
    const verifyRead = new Promise<void>((resolve) => {
      markVerifyRead = resolve;
    });
    let reads = 0;
    const spy = vi
      .spyOn(repository, 'findVerifiablePatByHash')
      .mockImplementation(async (tokenHash, now) => {
        const verified = await originalFind(tokenHash, now);
        reads += 1;
        if (reads === 1) {
          markVerifyRead();
          await verifyGate;
        }
        return verified;
      });
    try {
      const inFlight = patAuth.authenticate(rawToken, {
        requestId: `req-race-${label}-in-flight`,
      });
      await verifyRead;
      await mutate();
      releaseVerify();
      await inFlight;
    } finally {
      releaseVerify();
      spy.mockRestore();
    }
  }

  it('TC02: stale verify in flight during owner revoke cannot resurrect the revoked PAT in Redis (deterministic interleaving)', async () => {
    const seeded = await seedOwnerAgentPat();
    const ownerCookie = await signInCookie(e2e, seeded.ownerEmail);

    await runStaleVerifyRace(seeded.rawToken, 'revoke', async () => {
      await http()
        .post(
          `/api/users/me/ai-agents/${seeded.agentId}/tokens/${seeded.patId}/revoke`,
        )
        .set('Cookie', ownerCookie)
        .set('Origin', ORIGIN)
        .expect(200);
    });

    expect(await redis.get(authKey(seeded.tokenHash))).toBeNull();
    expect(
      await patAuth.authenticate(seeded.rawToken, {
        requestId: 'req-race-revoke-next',
      }),
    ).toEqual({ kind: 'invalid' });
  });

  it('TC02: stale verify in flight during admin agent deactivation cannot resurrect the PAT in Redis (deterministic interleaving)', async () => {
    const seeded = await seedOwnerAgentPat();
    const adminEmail = `shield-race-admin-${randomUUID().slice(0, 8)}@openplany.dev`;
    await createUser(e2e, adminEmail, { is_superuser: true });
    const adminCookie = await signInCookie(e2e, adminEmail);

    await runStaleVerifyRace(seeded.rawToken, 'deactivate', async () => {
      await http()
        .patch(`/api/admin/ai-agents/${seeded.agentId}/status`)
        .set('Cookie', adminCookie)
        .set('Origin', ORIGIN)
        .send({ isActive: false })
        .expect(200);
    });

    expect(await redis.get(authKey(seeded.tokenHash))).toBeNull();
    expect(
      await patAuth.authenticate(seeded.rawToken, {
        requestId: 'req-race-deactivate-next',
      }),
    ).toEqual({ kind: 'invalid' });
  });

  it('TC02: simulated Redis connection timeout falls back to PostgreSQL live verification and never fails open', async () => {
    const active = await seedOwnerAgentPat();
    const revoked = await seedOwnerAgentPat({ revoked: true });

    const reject = (): Promise<never> =>
      Promise.reject(
        Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }),
      );
    const brokenShield = {
      getCachedAuth: reject,
      getEvictionEpoch: reject,
      cachePatAuth: reject,
      evictPat: async () => undefined,
      hasPendingEvictions: () => false,
      consumeRateLimit: reject,
      recordHeartbeat: reject,
    } as unknown as PatRedisShieldService;
    const repository = e2e.app.get(PatAuthRepository);
    const brokenAuth = new PatAuthService(
      brokenShield,
      repository,
      new SystemClock(),
    );

    expect(
      await brokenAuth.authenticate(active.rawToken, { requestId: 'req-r1' }),
    ).toMatchObject({ kind: 'ok' });
    expect(
      await brokenAuth.authenticate(revoked.rawToken, { requestId: 'req-r2' }),
    ).toEqual({ kind: 'invalid' });

    // Live DB state still wins: deactivating the agent rejects the token
    // even while Redis is unavailable.
    await e2e.dataSource.query(
      'UPDATE users SET is_active = false WHERE id = $1',
      [active.agentId],
    );
    expect(
      await brokenAuth.authenticate(active.rawToken, { requestId: 'req-r3' }),
    ).toEqual({ kind: 'invalid' });
  });

  it('TC03: the 120th PAT request in 60s succeeds, the 121st returns rate_limited/PAT_RATE_LIMITED, and human cookie and sibling PATs keep working', async () => {
    const p1 = await seedOwnerAgentPat({ handle: 'rate.coder-1' });
    const siblingAgentId = await createUser(e2e, null, {
      is_bot: true,
      owner_user_id: p1.ownerId,
      username: `rate.sibling-${randomUUID().slice(0, 8)}`,
    });
    const p2 = await seedPatFor({
      ownerId: p1.ownerId,
      agentId: siblingAgentId,
    });

    for (let i = 1; i <= 120; i++) {
      const outcome = await patAuth.authenticate(p1.rawToken, {
        requestId: `req-tc03-${i}`,
      });
      expect(outcome).toMatchObject({ kind: 'ok' });
    }

    const limited = await patAuth.authenticate(p1.rawToken, {
      requestId: 'req-tc03-121',
    });
    expect(limited.kind).toBe('rate_limited');
    const retryAfterSeconds =
      limited.kind === 'rate_limited' ? limited.retryAfterSeconds : 0;
    expect(retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(retryAfterSeconds).toBeLessThanOrEqual(60);

    const error = patRateLimitedError(retryAfterSeconds);
    expect(error.getStatus()).toBe(429);
    expect(error.code).toBe('PAT_RATE_LIMITED');
    expect(error.retryAfterSeconds).toBe(retryAfterSeconds);
    expect(Number(error.retryAfterSeconds)).toBeGreaterThanOrEqual(1);
    expect(Number(error.retryAfterSeconds)).toBeLessThanOrEqual(60);

    // Human browser session and sibling PAT are isolated from P1's quota.
    const ownerCookie = await signInCookie(e2e, p1.ownerEmail);
    await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(await patAuth.authenticate(p2.rawToken)).toMatchObject({
      kind: 'ok',
    });
  });

  it('TC04: a concurrent burst of 135 PAT requests admits exactly 120 and rejects 15 with zero connection sleeping (L11)', async () => {
    const seeded = await seedOwnerAgentPat({ handle: 'burst.coder-1' });
    await shield.cachePatAuth({
      tokenHash: seeded.tokenHash,
      auth: {
        patId: seeded.patId,
        agentUserId: seeded.agentId,
        agentHandle: 'burst.coder-1',
        ownerUserId: seeded.ownerId,
        expiresAtMs: Date.now() + 300_000,
      },
      expectedEpoch: await shield.getEvictionEpoch(),
    });

    const outcomes = await Promise.all(
      Array.from({ length: 135 }, (_, i) =>
        patAuth.authenticate(seeded.rawToken, {
          requestId: `req-tc04-${i}`,
        }),
      ),
    );
    const ok = outcomes.filter((o) => o.kind === 'ok');
    const limited = outcomes.filter((o) => o.kind === 'rate_limited');
    expect(ok).toHaveLength(120);
    expect(limited.length).toBeGreaterThanOrEqual(15);
    expect(limited).toHaveLength(15);
    for (const outcome of limited) {
      if (outcome.kind !== 'rate_limited') continue;
      expect(outcome.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(outcome.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
  });

  it('TC05: 20 rapid PAT requests within 5s update pat:seen and write last_used_at/last_active to PostgreSQL exactly once', async () => {
    const target = await seedOwnerAgentPat({ handle: 'beat.coder-1' });
    const sibling = await seedOwnerAgentPat({ handle: 'beat.sibling-1' });

    await e2e.dataSource.query('DROP TABLE IF EXISTS _pat_update_probe');
    await e2e.dataSource.query(
      `CREATE TABLE _pat_update_probe (table_name text NOT NULL, row_id uuid NOT NULL)`,
    );
    await e2e.dataSource.query(
      `CREATE OR REPLACE FUNCTION _record_pat_update() RETURNS trigger AS $$
       BEGIN
         INSERT INTO _pat_update_probe (table_name, row_id)
         VALUES (TG_TABLE_NAME, NEW.id);
         RETURN NEW;
       END;
       $$ LANGUAGE plpgsql`,
    );
    await e2e.dataSource.query(
      `CREATE TRIGGER _pat_update_probe_pat AFTER UPDATE ON personal_access_tokens
       FOR EACH ROW EXECUTE FUNCTION _record_pat_update()`,
    );
    await e2e.dataSource.query(
      `CREATE TRIGGER _pat_update_probe_users AFTER UPDATE ON users
       FOR EACH ROW EXECUTE FUNCTION _record_pat_update()`,
    );

    try {
      const startMs = Date.now();
      const outcomes = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          patAuth.authenticate(target.rawToken, {
            ip: '203.0.113.7',
            requestId: `req-tc05-${i}`,
          }),
        ),
      );
      expect(outcomes.every((o) => o.kind === 'ok')).toBe(true);

      const seenRaw = await redis.get(`e2e:pat:seen:${target.patId}`);
      expect(seenRaw).not.toBeNull();
      const seenMs = Date.parse(seenRaw!);
      expect(seenMs).toBeGreaterThanOrEqual(startMs - 1000);
      expect(seenMs).toBeLessThanOrEqual(Date.now() + 1000);
      const seenTtl = await redis.ttl(`e2e:pat:seen:${target.patId}`);
      expect(seenTtl).toBeGreaterThan(0);
      expect(seenTtl).toBeLessThanOrEqual(86_400);

      const probeRows = await e2e.dataSource.query<
        { table_name: string; row_id: string }[]
      >('SELECT table_name, row_id FROM _pat_update_probe');
      expect(probeRows).toHaveLength(2);
      expect(
        probeRows.filter((r) => r.table_name === 'personal_access_tokens'),
      ).toEqual([
        { table_name: 'personal_access_tokens', row_id: target.patId },
      ]);
      expect(probeRows.filter((r) => r.table_name === 'users')).toEqual([
        { table_name: 'users', row_id: target.agentId },
      ]);

      const patRows = await e2e.dataSource.query<
        {
          last_used_at: Date | null;
          last_used_ip: string | null;
        }[]
      >(
        `SELECT last_used_at, last_used_ip FROM personal_access_tokens WHERE id = ANY($1)`,
        [[target.patId, sibling.patId]],
      );
      expect(patRows).toHaveLength(2);
      const targetPatRow = patRows.find(
        (r) => r.last_used_at !== null && r.last_used_ip === '203.0.113.7',
      );
      expect(targetPatRow).toBeDefined();
      expect(patRows.filter((r) => r.last_used_at === null).length).toBe(1);

      const userRows = await e2e.dataSource.query<
        { id: string; last_active: Date | null }[]
      >(`SELECT id, last_active FROM users WHERE id = ANY($1)`, [
        [target.agentId, sibling.agentId],
      ]);
      expect(
        userRows.find((r) => r.id === target.agentId)!.last_active,
      ).not.toBeNull();
      expect(
        userRows.find((r) => r.id === sibling.agentId)!.last_active,
      ).toBeNull();
      expect(patRows).toHaveLength(2);
      // Sibling PAT hash differs from the target's token hash.
      expect(
        createHash('sha256').update(sibling.rawToken, 'utf8').digest('hex'),
      ).toBe(sibling.tokenHash);
    } finally {
      await e2e.dataSource.query(
        'DROP TRIGGER IF EXISTS _pat_update_probe_pat ON personal_access_tokens',
      );
      await e2e.dataSource.query(
        'DROP TRIGGER IF EXISTS _pat_update_probe_users ON users',
      );
      await e2e.dataSource.query(
        'DROP FUNCTION IF EXISTS _record_pat_update()',
      );
      await e2e.dataSource.query('DROP TABLE IF EXISTS _pat_update_probe');
    }
  });
});
