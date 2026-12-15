import { createHash } from 'node:crypto';
import request from 'supertest';
import { PAT_ADMIN_SEARCH_LIMIT } from '@repo/contracts';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  signInCookie,
} from './helpers/e2eUsers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Admin agent PAT lookup & emergency revoke (/api/admin/ai-agents/tokens, TC14–TC15)', () => {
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
  async function seedPat(params: {
    agentId: string;
    ownerId: string;
    name: string;
    tokenPrefix: string;
    expiresAt?: Date;
    lastUsedAt?: Date | null;
    lastUsedIp?: string | null;
  }): Promise<string> {
    const rows = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO personal_access_tokens
         (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, last_used_at, last_used_ip, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
       RETURNING id`,
      [
        params.agentId,
        params.ownerId,
        params.name,
        params.tokenPrefix,
        createHash('sha256').update(params.tokenPrefix).digest('hex'),
        params.expiresAt ?? new Date(Date.now() + 30 * DAY_MS),
        params.lastUsedAt ?? null,
        params.lastUsedIp ?? null,
      ],
    );
    return rows[0]!.id;
  }

  async function createInstanceAdmin(
    email: string,
  ): Promise<{ id: string; cookie: string }> {
    const id = await createUser(e2e, email, { is_superuser: true });
    return { id, cookie: await signInCookie(e2e, email) };
  }

  it('TC14: the Instance admin locates a leaked PAT by a literal 10-char underscore prefix and emergency-revokes it', async () => {
    const ownerId = await createUser(e2e, 'leak-owner@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'leak-owner@openplany.dev');
    const agentId = await createOwnedAgent(ownerCookie, 'leak.owner-1');

    const matchedId = await seedPat({
      agentId,
      ownerId,
      name: 'Leaked workstation key',
      tokenPrefix: 'op_pat_7f_12345',
      lastUsedAt: new Date(Date.now() - DAY_MS),
      lastUsedIp: '203.0.113.7',
    });
    const excludedId = await seedPat({
      agentId,
      ownerId,
      name: 'Unrelated key',
      tokenPrefix: 'op_pat_7fX12345',
    });

    const admin = await createInstanceAdmin('leak-admin@openplany.dev');

    // 10-char prefix whose `_` chars are literals, not SQL wildcards (A3).
    const search = await http()
      .get('/api/admin/ai-agents/tokens')
      .query({ prefix: 'op_pat_7f_' })
      .set('Cookie', admin.cookie)
      .expect(200);

    expect(search.body.items).toHaveLength(1);
    const item = search.body.items[0] as Record<string, unknown>;
    expect(item.id).toBe(matchedId);
    expect(item.tokenPrefix).toBe('op_pat_7f_12345');
    expect(item.name).toBe('Leaked workstation key');
    expect(item.handle).toBe('leak.owner-1');
    expect(item.owner).toMatchObject({
      id: ownerId,
      email: 'leak-owner@openplany.dev',
      isActive: true,
    });
    expect(item.lastUsedIp).toBe('203.0.113.7');
    expect(item.revokedAt).toBeNull();
    expect(Object.keys(item).sort()).toEqual([
      'createdAt',
      'expiresAt',
      'handle',
      'id',
      'lastUsedAt',
      'lastUsedIp',
      'name',
      'owner',
      'revokeReason',
      'revokedAt',
      'tokenPrefix',
    ]);
    expect(JSON.stringify(search.body)).not.toContain('rawToken');
    expect(JSON.stringify(search.body)).not.toContain('tokenHash');

    // A full 15-char prefix uses exact equality and finds the other key.
    const exact = await http()
      .get('/api/admin/ai-agents/tokens')
      .query({ prefix: 'op_pat_7fX12345' })
      .set('Cookie', admin.cookie)
      .expect(200);
    expect(exact.body.items).toHaveLength(1);
    expect(exact.body.items[0].id).toBe(excludedId);

    // Emergency revoke: passwordless, stamps admin_emergency, idempotent.
    const first = await http()
      .post(`/api/admin/ai-agents/tokens/${matchedId}/revoke`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({})
      .expect(200);
    expect(first.body.revokeReason).toBe('admin_emergency');
    expect(first.body.revokedAt).toBeTypeOf('string');
    expect(first.body.handle).toBe('leak.owner-1');

    const repeat = await http()
      .post(`/api/admin/ai-agents/tokens/${matchedId}/revoke`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({})
      .expect(200);
    expect(repeat.body.revokeReason).toBe('admin_emergency');
    expect(repeat.body.revokedAt).toBe(first.body.revokedAt);

    // The DB row keeps the first attribution for forensics (S3, S5).
    const rows = await e2e.dataSource.query<
      {
        id: string;
        revoked_at: Date | null;
        revoked_by_id: string | null;
        revoke_reason: string | null;
      }[]
    >(
      `SELECT id, revoked_at, revoked_by_id, revoke_reason FROM personal_access_tokens
       WHERE id IN ($1, $2)`,
      [matchedId, excludedId],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const matchedRow = byId.get(matchedId);
    expect(matchedRow?.revoked_at).not.toBeNull();
    expect(matchedRow?.revoked_by_id).toBe(admin.id);
    expect(matchedRow?.revoke_reason).toBe('admin_emergency');
    const excludedRow = byId.get(excludedId);
    expect(excludedRow?.revoked_at).toBeNull();
    expect(excludedRow?.revoke_reason).toBeNull();
  });

  it('TC14: the prefix search stays bounded to PAT_ADMIN_SEARCH_LIMIT rows', async () => {
    const ownerId = await createUser(e2e, 'bulk-owner@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'bulk-owner@openplany.dev');
    const agentId = await createOwnedAgent(ownerCookie, 'bulk.owner-1');
    const admin = await createInstanceAdmin('bulk-admin@openplany.dev');

    // 30 keys sharing the first 10 chars "op_pat_bk1" — the response is
    // bounded to PAT_ADMIN_SEARCH_LIMIT (25) rows.
    for (let i = 1; i <= 30; i++) {
      await seedPat({
        agentId,
        ownerId,
        name: `Bulk key ${i}`,
        tokenPrefix: `op_pat_bk1${String(i).padStart(3, '0')}`,
      });
    }

    const search = await http()
      .get('/api/admin/ai-agents/tokens')
      .query({ prefix: 'op_pat_bk1' })
      .set('Cookie', admin.cookie)
      .expect(200);
    expect(search.body.items).toHaveLength(PAT_ADMIN_SEARCH_LIMIT);
  });

  it('TC15: short, malformed, or missing prefixes are rejected with 400 and non-admin callers get 403', async () => {
    const admin = await createInstanceAdmin('reject-admin@openplany.dev');

    // 9 chars (< 10) → PAT_PREFIX_QUERY_TOO_SHORT.
    const short = await http()
      .get('/api/admin/ai-agents/tokens')
      .query({ prefix: 'op_pat_12' })
      .set('Cookie', admin.cookie)
      .expect(400);
    expect(short.body.code).toBe('PAT_PREFIX_QUERY_TOO_SHORT');
    expect(short.body.fields?.prefix).toBeTypeOf('string');

    // 16 chars (> 15) → same code (malformed).
    const long = await http()
      .get('/api/admin/ai-agents/tokens')
      .query({ prefix: 'op_pat_123456789' })
      .set('Cookie', admin.cookie)
      .expect(400);
    expect(long.body.code).toBe('PAT_PREFIX_QUERY_TOO_SHORT');

    // Wrong characters → same code (malformed).
    const badChars = await http()
      .get('/api/admin/ai-agents/tokens')
      .query({ prefix: 'op_pat_7$' })
      .set('Cookie', admin.cookie)
      .expect(400);
    expect(badChars.body.code).toBe('PAT_PREFIX_QUERY_TOO_SHORT');

    // Missing prefix entirely → 400 VALIDATION_ERROR, never a 5xx.
    const missing = await http()
      .get('/api/admin/ai-agents/tokens')
      .set('Cookie', admin.cookie)
      .expect(400);
    expect(missing.body.code).toBe('VALIDATION_ERROR');

    // Regular signed-in users get 403 on both admin token routes.
    await createUser(e2e, 'reject-regular@openplany.dev');
    const regularCookie = await signInCookie(
      e2e,
      'reject-regular@openplany.dev',
    );

    const forbiddenGet = await http()
      .get('/api/admin/ai-agents/tokens')
      .query({ prefix: 'op_pat_7f_' })
      .set('Cookie', regularCookie)
      .expect(403);
    expect(forbiddenGet.body.code).toBe('FORBIDDEN');

    const forbiddenPost = await http()
      .post(`/api/admin/ai-agents/tokens/${crypto.randomUUID()}/revoke`)
      .set('Cookie', regularCookie)
      .set('Origin', ORIGIN)
      .send({})
      .expect(403);
    expect(forbiddenPost.body.code).toBe('FORBIDDEN');
  });
});
