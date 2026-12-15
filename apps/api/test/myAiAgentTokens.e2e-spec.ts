import { createHash } from 'node:crypto';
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

describe('Agent PAT minting API (/api/users/me/ai-agents/:agentId/tokens, TC06–TC10)', () => {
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
  }): Promise<void> {
    await e2e.dataSource.query(
      `INSERT INTO personal_access_tokens
         (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at, revoked_at, revoked_by_id, revoke_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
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
      ],
    );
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
});
