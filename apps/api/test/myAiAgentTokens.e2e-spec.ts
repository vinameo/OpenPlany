import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { PAT_RAW_LENGTH, PAT_RAW_PATTERN } from '@repo/contracts';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  DEFAULT_E2E_PASSWORD,
  signInCookie,
} from './helpers/e2eUsers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Agent PAT minting API (/api/users/me/ai-agents/:agentId/tokens, TC06–TC13)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp();
  });

  beforeEach(async () => {
    await e2e.reset();
  });

  afterAll(async () => {
    await e2e.app.close();
  });

  const http = () => request(e2e.app.getHttpServer());

  async function createOwnedAgent(
    cookie: string,
    handle: string,
  ): Promise<string> {
    const res = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle, displayName: 'Agent' })
      .expect(201);
    return res.body.id as string;
  }

  /** Seeds a PAT row directly; the hash is deterministic per prefix. */
  async function seedPatRow(params: {
    agentId: string;
    ownerId: string;
    name: string;
    tokenPrefix: string;
    expiresAt: Date;
    createdAt?: Date;
    revokedAt?: Date;
    lastUsedAt?: Date | null;
    lastUsedIp?: string | null;
  }): Promise<string> {
    const rows = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO personal_access_tokens
         (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at, revoked_at, revoked_by_id, revoke_reason, last_used_at, last_used_ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id`,
      [
        params.agentId,
        params.ownerId,
        params.name,
        params.tokenPrefix,
        createHash('sha256').update(params.tokenPrefix).digest('hex'),
        params.expiresAt,
        params.createdAt ?? new Date(),
        params.revokedAt ?? null,
        params.revokedAt ? params.ownerId : null,
        params.revokedAt ? 'owner_revoked' : null,
        params.lastUsedAt ?? null,
        params.lastUsedIp ?? null,
      ],
    );
    return rows[0]!.id;
  }

  function mint(agentId: string, cookie: string, name = 'MacBook M3') {
    return http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({
        name,
        expiresInDays: 90,
        currentPassword: DEFAULT_E2E_PASSWORD,
      });
  }

  it('TC06: owner mints a PAT with the valid password and receives the 50-char rawToken once', async () => {
    const ownerId = await createUser(e2e, 'pat-owner@openplany.dev');
    const cookie = await signInCookie(e2e, 'pat-owner@openplany.dev');
    const agentId = await createOwnedAgent(cookie, 'pat.owner-1');

    const res = await mint(agentId, cookie).expect(201);

    const rawToken = res.body.rawToken as string;
    expect(rawToken).toMatch(PAT_RAW_PATTERN);
    expect(rawToken).toHaveLength(PAT_RAW_LENGTH);
    expect(res.body.tokenPrefix).toBe(rawToken.slice(0, 15));
    expect(res.body.tokenPrefix).toHaveLength(15);
    expect(res.body.name).toBe('MacBook M3');
    expect(Object.keys(res.body).sort()).toEqual([
      'createdAt',
      'expiresAt',
      'id',
      'name',
      'rawToken',
      'tokenPrefix',
    ]);

    const expiresAt = new Date(res.body.expiresAt as string);
    expect(expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 90 * DAY_MS - 60_000,
    );
    expect(expiresAt.getTime()).toBeLessThan(Date.now() + 90 * DAY_MS + 60_000);

    // PostgreSQL stores only the prefix and the SHA-256 hash — never the
    // raw token or any byte of its secret part.
    const rows = await e2e.dataSource.query<
      {
        name: string;
        token_prefix: string;
        token_hash: string;
        agent_user_id: string;
        owner_user_id: string;
      }[]
    >(
      `SELECT name, token_prefix, token_hash, agent_user_id, owner_user_id
       FROM personal_access_tokens WHERE id = $1`,
      [res.body.id as string],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).toBe(
      createHash('sha256').update(rawToken, 'utf8').digest('hex'),
    );
    expect(rows[0]!.token_hash).toHaveLength(64);
    expect(rows[0]!.token_prefix).toBe(rawToken.slice(0, 15));
    expect(rows[0]!.agent_user_id).toBe(agentId);
    expect(rows[0]!.owner_user_id).toBe(ownerId);
    expect(JSON.stringify(rows[0])).not.toContain(rawToken.slice(15));
  });

  it('TC07: wrong currentPassword fails 400 on the field, locks out at 5 with 429 + Retry-After, and never consumes the PUT /users/me/password budget', async () => {
    await createUser(e2e, 'pat-lock@openplany.dev');
    const cookie = await signInCookie(e2e, 'pat-lock@openplany.dev');
    const agentId = await createOwnedAgent(cookie, 'pat.lock-1');

    for (let i = 1; i <= 5; i++) {
      const res = await http()
        .post(`/api/users/me/ai-agents/${agentId}/tokens`)
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .send({
          name: `Attempt ${i}`,
          expiresInDays: 90,
          currentPassword: 'WrongPassword999!',
        })
        .expect(400);
      expect(res.body.code).toBe('CURRENT_PASSWORD_INCORRECT');
      expect(res.body.fields?.currentPassword).toBeTypeOf('string');
    }

    // 6th attempt is blocked before the password check, even with the
    // correct password.
    const blocked = await http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Blocked attempt',
        expiresInDays: 90,
        currentPassword: DEFAULT_E2E_PASSWORD,
      })
      .expect(429);
    expect(blocked.body.code).toBe('TOO_MANY_PASSWORD_ATTEMPTS');
    expect(blocked.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.headers['retry-after']).toBeDefined();

    // The change-password flow owns a separate lockout budget (A2): with the
    // PAT limiter full, PUT /users/me/password still succeeds.
    await http()
      .put('/api/users/me/password')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({
        currentPassword: DEFAULT_E2E_PASSWORD,
        newPassword: 'BrandNewSecret999!',
      })
      .expect(200);

    // And nothing was minted at any point.
    const count = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM personal_access_tokens`,
    );
    expect(count[0]!.count).toBe(0);
  });

  it('TC08: minting is rejected for human IDs and foreign agents (404) and inactive owned agents (422)', async () => {
    const ownerAId = await createUser(e2e, 'pat-a@openplany.dev');
    const cookieA = await signInCookie(e2e, 'pat-a@openplany.dev');
    const pausedAgentId = await createOwnedAgent(cookieA, 'pat.a-2');

    await createUser(e2e, 'pat-b@openplany.dev');
    const cookieB = await signInCookie(e2e, 'pat-b@openplany.dev');
    const foreignAgentId = await createOwnedAgent(cookieB, 'pat.b-1');

    // Owner A pauses their own agent through the management API.
    await http()
      .patch(`/api/users/me/ai-agents/${pausedAgentId}`)
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);

    // (a) owner A's own human user ID → 404
    const humanRes = await mint(ownerAId, cookieA).expect(404);
    expect(humanRes.body.code).toBe('AGENT_NOT_FOUND');

    // (b) Employee B's agent → 404 (zero cross-owner leakage)
    const foreignRes = await mint(foreignAgentId, cookieA).expect(404);
    expect(foreignRes.body.code).toBe('AGENT_NOT_FOUND');

    // (c) owner A's paused agent → 422
    const pausedRes = await mint(pausedAgentId, cookieA).expect(422);
    expect(pausedRes.body.code).toBe('AGENT_INACTIVE');

    const count = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM personal_access_tokens`,
    );
    expect(count[0]!.count).toBe(0);
  });

  it('TC09: expired and revoked PATs never block active slots — the 2nd active mints, the 3rd fails 409 PAT_ACTIVE_LIMIT_REACHED', async () => {
    const ownerId = await createUser(e2e, 'pat-rotate@openplany.dev');
    const cookie = await signInCookie(e2e, 'pat-rotate@openplany.dev');
    const agentId = await createOwnedAgent(cookie, 'pat.rotate-1');

    const now = Date.now();
    // 1 active, 1 revoked, 1 expired: only the active one occupies a slot.
    await seedPatRow({
      agentId,
      ownerId,
      name: 'Active seed',
      tokenPrefix: 'op_pat_active01',
      expiresAt: new Date(now + 30 * DAY_MS),
    });
    await seedPatRow({
      agentId,
      ownerId,
      name: 'Revoked seed',
      tokenPrefix: 'op_pat_revoked1',
      expiresAt: new Date(now + 30 * DAY_MS),
      revokedAt: new Date(now - DAY_MS),
    });
    await seedPatRow({
      agentId,
      ownerId,
      name: 'Expired seed',
      tokenPrefix: 'op_pat_expired1',
      expiresAt: new Date(now - 10 * DAY_MS),
      createdAt: new Date(now - 40 * DAY_MS),
    });

    // 2nd active PAT: allowed for zero-downtime rotation.
    const second = await mint(agentId, cookie, 'Rotation key').expect(201);
    expect(second.body.rawToken as string).toMatch(PAT_RAW_PATTERN);

    // 3rd active PAT: rejected until one active PAT is revoked.
    const third = await mint(agentId, cookie, 'Third key').expect(409);
    expect(third.body.code).toBe('PAT_ACTIVE_LIMIT_REACHED');

    const activeCount = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM personal_access_tokens
       WHERE agent_user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [agentId],
    );
    expect(activeCount[0]!.count).toBe(2);
  });

  it('TC10: five concurrent mints over one active PAT produce exactly one 201 and four 409 under the agent row lock (L11)', async () => {
    const ownerId = await createUser(e2e, 'pat-race@openplany.dev');
    const cookie = await signInCookie(e2e, 'pat-race@openplany.dev');
    const agentId = await createOwnedAgent(cookie, 'pat.race-1');

    await seedPatRow({
      agentId,
      ownerId,
      name: 'Active seed',
      tokenPrefix: 'op_pat_race0001',
      expiresAt: new Date(Date.now() + 30 * DAY_MS),
    });

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => mint(agentId, cookie, 'Concurrent key')),
    );

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    for (const r of responses.filter((x) => x.status === 409)) {
      expect(r.body.code).toBe('PAT_ACTIVE_LIMIT_REACHED');
    }

    const activeCount = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM personal_access_tokens
       WHERE agent_user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [agentId],
    );
    expect(activeCount[0]!.count).toBe(2);
  });

  it('TC12: owner revokes a PAT in one click without a password prompt, idempotently, freeing a rotation slot', async () => {
    const ownerId = await createUser(e2e, 'pat-revoke@openplany.dev');
    const cookie = await signInCookie(e2e, 'pat-revoke@openplany.dev');
    const agentId = await createOwnedAgent(cookie, 'pat.revoke-1');

    // Employee B's agent holds T3 — it must stay untouched (PS8).
    const ownerBId = await createUser(e2e, 'pat-b2@openplany.dev');
    const cookieB = await signInCookie(e2e, 'pat-b2@openplany.dev');
    const agentBId = await createOwnedAgent(cookieB, 'pat.b2-1');

    const t1 = await seedPatRow({
      agentId,
      ownerId,
      name: 'T1 MacBook',
      tokenPrefix: 'op_pat_t1000001',
      expiresAt: new Date(Date.now() + 30 * DAY_MS),
      lastUsedAt: new Date(Date.now() - DAY_MS),
      lastUsedIp: '198.51.100.23',
    });
    const t2 = await seedPatRow({
      agentId,
      ownerId,
      name: 'T2 Server',
      tokenPrefix: 'op_pat_t2000001',
      expiresAt: new Date(Date.now() + 30 * DAY_MS),
    });
    const t3 = await seedPatRow({
      agentId: agentBId,
      ownerId: ownerBId,
      name: 'T3 Foreign',
      tokenPrefix: 'op_pat_t3000001',
      expiresAt: new Date(Date.now() + 30 * DAY_MS),
    });

    // The agent list reports both active keys (T03 activeTokenCount).
    const listBefore = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .expect(200);
    const mine = (
      listBefore.body.items as { id: string; activeTokenCount: number }[]
    ).find((i) => i.id === agentId);
    expect(mine?.activeTokenCount).toBe(2);

    // First revoke: empty JSON body, no currentPassword anywhere.
    const first = await http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens/${t1}/revoke`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({})
      .expect(200);
    expect(first.body.revokedAt).toBeTypeOf('string');
    expect(first.body.revokeReason).toBe('owner_revoked');
    expect(first.body.id).toBe(t1);

    // Repeating the same call stays 200 OK with the original attribution.
    const second = await http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens/${t1}/revoke`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({})
      .expect(200);
    expect(second.body.revokeReason).toBe('owner_revoked');
    expect(second.body.revokedAt).toBe(first.body.revokedAt);

    // The listing keeps the revoked row for audit, exposes lastUsedIp, and
    // never carries rawToken or tokenHash (Q1).
    const tokens = await http()
      .get(`/api/users/me/ai-agents/${agentId}/tokens`)
      .set('Cookie', cookie)
      .expect(200);
    const revokedRow = (tokens.body.items as Record<string, unknown>[]).find(
      (i) => i.id === t1,
    );
    expect(revokedRow?.revokedAt).toBe(first.body.revokedAt);
    expect(revokedRow?.revokeReason).toBe('owner_revoked');
    expect(revokedRow?.lastUsedIp).toBe('198.51.100.23');
    expect(Object.keys(revokedRow!).sort()).toEqual([
      'createdAt',
      'expiresAt',
      'id',
      'lastUsedAt',
      'lastUsedIp',
      'name',
      'revokeReason',
      'revokedAt',
      'tokenPrefix',
    ]);
    expect(JSON.stringify(tokens.body)).not.toContain('rawToken');
    expect(JSON.stringify(tokens.body)).not.toContain('tokenHash');

    // T2 stays active and Employee B's T3 stays untouched (PS8).
    const rows = await e2e.dataSource.query<
      { id: string; revoked_at: Date | null; revoke_reason: string | null }[]
    >(
      `SELECT id, revoked_at, revoke_reason FROM personal_access_tokens
       WHERE id IN ($1, $2, $3)`,
      [t1, t2, t3],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(t1)?.revoked_at).not.toBeNull();
    expect(byId.get(t1)?.revoke_reason).toBe('owner_revoked');
    expect(byId.get(t2)?.revoked_at).toBeNull();
    expect(byId.get(t3)?.revoked_at).toBeNull();

    // The freed slot shows on the agent list, so a replacement mints 201.
    const listAfter = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .expect(200);
    const mineAfter = (
      listAfter.body.items as { id: string; activeTokenCount: number }[]
    ).find((i) => i.id === agentId);
    expect(mineAfter?.activeTokenCount).toBe(1);
    await mint(agentId, cookie, 'Replacement key').expect(201);

    // An unknown tokenId under the owned agent is PAT_NOT_FOUND, not 5xx.
    const unknown = await http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens/${randomUUID()}/revoke`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({})
      .expect(404);
    expect(unknown.body.code).toBe('PAT_NOT_FOUND');
  });

  it('TC13: a foreign employee can neither list nor revoke the agent tokens of another owner (404 AGENT_NOT_FOUND)', async () => {
    const ownerAId = await createUser(e2e, 'pat-a3@openplany.dev');
    const cookieA = await signInCookie(e2e, 'pat-a3@openplany.dev');
    const agentAId = await createOwnedAgent(cookieA, 'pat.a3-1');
    const tokenAId = await seedPatRow({
      agentId: agentAId,
      ownerId: ownerAId,
      name: 'A secret key',
      tokenPrefix: 'op_pat_a3000001',
      expiresAt: new Date(Date.now() + 30 * DAY_MS),
    });

    await createUser(e2e, 'pat-b3@openplany.dev');
    const cookieB = await signInCookie(e2e, 'pat-b3@openplany.dev');

    const listRes = await http()
      .get(`/api/users/me/ai-agents/${agentAId}/tokens`)
      .set('Cookie', cookieB)
      .expect(404);
    expect(listRes.body.code).toBe('AGENT_NOT_FOUND');

    const revokeRes = await http()
      .post(`/api/users/me/ai-agents/${agentAId}/tokens/${tokenAId}/revoke`)
      .set('Cookie', cookieB)
      .set('Origin', ORIGIN)
      .send({})
      .expect(404);
    expect(revokeRes.body.code).toBe('AGENT_NOT_FOUND');

    // Employee A's token remains unrevoked.
    const rows = await e2e.dataSource.query<{ revoked_at: Date | null }[]>(
      `SELECT revoked_at FROM personal_access_tokens WHERE id = $1`,
      [tokenAId],
    );
    expect(rows[0]!.revoked_at).toBeNull();
  });

  it('TC12 (design.md Clarifications): the owner may still list and revoke the keys of an admin-held agent', async () => {
    const ownerId = await createUser(e2e, 'pat-held@openplany.dev');
    const cookie = await signInCookie(e2e, 'pat-held@openplany.dev');
    const agentId = await createOwnedAgent(cookie, 'pat.held-1');
    const tokenId = await seedPatRow({
      agentId,
      ownerId,
      name: 'Held agent key',
      tokenPrefix: 'op_pat_h1000001',
      expiresAt: new Date(Date.now() + 30 * DAY_MS),
      lastUsedAt: new Date(Date.now() - DAY_MS),
      lastUsedIp: '192.0.2.44',
    });

    // The Instance admin holds the agent (is_active = false); the hold
    // pauses the identity without cascading any revocation (from 0005).
    await createUser(e2e, 'pat-hold-admin@openplany.dev', {
      is_superuser: true,
    });
    const adminCookie = await signInCookie(e2e, 'pat-hold-admin@openplany.dev');
    await http()
      .patch(`/api/admin/ai-agents/${agentId}/status`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);

    // Minting is refused (422 AGENT_INACTIVE) — the hold implies inactive.
    const refused = await mint(agentId, cookie).expect(422);
    expect(refused.body.code).toBe('AGENT_INACTIVE');

    // ...but the owner may still list (lastUsedIp included) and revoke.
    const tokens = await http()
      .get(`/api/users/me/ai-agents/${agentId}/tokens`)
      .set('Cookie', cookie)
      .expect(200);
    expect(tokens.body.items).toHaveLength(1);
    expect(tokens.body.items[0].id).toBe(tokenId);
    expect(tokens.body.items[0].lastUsedIp).toBe('192.0.2.44');
    expect(tokens.body.items[0].revokedAt).toBeNull();

    await http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens/${tokenId}/revoke`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({})
      .expect(200);

    // The hold itself never stamped a revocation — only the owner's
    // 1-click revoke did, with the owner attribution.
    const rows = await e2e.dataSource.query<
      { revoked_at: Date | null; revoke_reason: string | null }[]
    >(
      `SELECT revoked_at, revoke_reason FROM personal_access_tokens WHERE id = $1`,
      [tokenId],
    );
    expect(rows[0]!.revoked_at).not.toBeNull();
    expect(rows[0]!.revoke_reason).toBe('owner_revoked');
  });
});
