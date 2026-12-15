import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import request from 'supertest';
import {
  DEFAULT_PROJECT_COVER,
  DEFAULT_PROJECT_ICON,
  DEFAULT_PROJECT_ICON_COLOR,
} from '@repo/contracts';
import { mintAgentPatSecret } from '../src/aiAgents/agentPatSecrets.js';
import { REDIS_CLIENT } from '../src/redis/redis.module.js';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  signInCookie,
} from './helpers/e2eUsers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface SeededPat {
  patId: string;
  rawToken: string;
  tokenPrefix: string;
}

describe('PAT error-loop circuit breaker and telemetry (TC11–TC13)', () => {
  let e2e: E2eApp;
  let redis: Redis;

  beforeAll(async () => {
    e2e = await createE2eApp();
    redis = e2e.app.get<Redis>(REDIS_CLIENT);
  });

  beforeEach(async () => {
    await e2e.reset();
  });

  afterAll(async () => {
    await e2e.app.close();
  });

  const http = () => request(e2e.app.getHttpServer());

  async function seedPatFor(
    ownerId: string,
    agentId: string,
  ): Promise<SeededPat> {
    const secret = mintAgentPatSecret();
    const rows = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO personal_access_tokens
         (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at, revoked_at, revoked_by_id, revoke_reason)
       VALUES ($1, $2, 'Loop key', $3, $4, $5, now(), NULL, NULL, NULL)
       RETURNING id`,
      [
        agentId,
        ownerId,
        secret.tokenPrefix,
        secret.tokenHash,
        new Date(Date.now() + 30 * DAY_MS),
      ],
    );
    return {
      patId: rows[0]!.id,
      rawToken: secret.rawToken,
      tokenPrefix: secret.tokenPrefix,
    };
  }

  async function createProject(
    ownerCookie: string,
    slug: string,
    identifier: string,
  ): Promise<string> {
    const res = await http()
      .post(`/api/workspaces/${slug}/projects`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({
        name: `Project ${identifier}`,
        identifier,
        description: '',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    return res.body.project.id as string;
  }

  async function setupProjectWithAgent(
    options: {
      identifiers?: string[];
      handle?: string;
    } = {},
  ) {
    const tag = randomUUID().slice(0, 8);
    const ownerEmail = `loop-owner-${tag}@openplany.dev`;
    const ownerId = await createUser(e2e, ownerEmail, { is_superuser: true });
    const ownerCookie = await signInCookie(e2e, ownerEmail);
    const slug = `loop-${tag}`;
    await http()
      .post('/api/workspaces')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ name: `Loop WS ${slug}`, slug, organizationSize: '2-10' })
      .expect(201);

    const identifiers = options.identifiers ?? ['OPS'];
    const projects: { id: string; identifier: string }[] = [];
    for (const identifier of identifiers) {
      projects.push({
        id: await createProject(ownerCookie, slug, identifier),
        identifier,
      });
    }

    const agentRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({
        handle: options.handle ?? 'loop.coder-1',
        displayName: 'Loop Coder',
      })
      .expect(201);
    const agentId = agentRes.body.id as string;
    for (const project of projects) {
      await http()
        .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${project.id}`)
        .set('Cookie', ownerCookie)
        .set('Origin', ORIGIN)
        .send({ scopedRole: 'contributor' })
        .expect(200);
    }
    const pat = await seedPatFor(ownerId, agentId);
    return { ownerId, ownerEmail, ownerCookie, slug, projects, agentId, pat };
  }

  function workItemsPath(slug: string, identifier: string): string {
    return `/api/workspaces/${slug}/projects/${identifier}/work-items`;
  }

  it('TC11: the 6th identical 4xx error within 15s trips the 60s AGENT_LOOP_DETECTED breaker and blocks the next call', async () => {
    const { ownerCookie, slug, projects, pat } = await setupProjectWithAgent();
    const identifier = projects[0]!.identifier;
    const auth = `Bearer ${pat.rawToken}`;
    const path = workItemsPath(slug, identifier);

    for (let i = 1; i <= 5; i++) {
      const res = await http()
        .post(path)
        .set('Authorization', auth)
        .send({})
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
    expect(await redis.get(`e2e:pat:tripped:${pat.patId}`)).toBeNull();

    const sixth = await http()
      .post(path)
      .set('Authorization', auth)
      .send({})
      .expect(400);
    expect(sixth.body.code).toBe('VALIDATION_ERROR');

    expect(await redis.get(`e2e:pat:tripped:${pat.patId}`)).toBe('1');
    const trippedTtl = await redis.ttl(`e2e:pat:tripped:${pat.patId}`);
    expect(trippedTtl).toBeGreaterThanOrEqual(1);
    expect(trippedTtl).toBeLessThanOrEqual(60);

    const lastTripRaw = await redis.get(`e2e:pat:last_trip:${pat.patId}`);
    expect(lastTripRaw).not.toBeNull();
    const lastTrip = JSON.parse(lastTripRaw!) as Record<string, unknown>;
    expect(lastTrip).toMatchObject({
      patId: pat.patId,
      tokenPrefix: pat.tokenPrefix,
      errorCode: 'VALIDATION_ERROR',
    });
    expect(lastTrip.route).toContain('/work-items');
    expect(Number.isFinite(Date.parse(String(lastTrip.trippedAt)))).toBe(true);
    const lastTripTtl = await redis.ttl(`e2e:pat:last_trip:${pat.patId}`);
    expect(lastTripTtl).toBeGreaterThan(0);
    expect(lastTripTtl).toBeLessThanOrEqual(86_400);

    const blocked = await http()
      .get(`/api/workspaces/${slug}/projects/${identifier}`)
      .set('Authorization', auth)
      .expect(429);
    expect(blocked.body.code).toBe('AGENT_LOOP_DETECTED');
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(blocked.body.retryAfterSeconds).toBe(retryAfter);

    // Human owner cookie is completely isolated from the agent breaker.
    await http()
      .get(`/api/workspaces/${slug}/projects/${identifier}`)
      .set('Cookie', ownerCookie)
      .expect(200);
  });

  it('TC12: personal, project and admin AI agent lists expose lastSeenAt and loopAlert, and revoke clears loopAlert at 0ms', async () => {
    const { ownerCookie, slug, projects, agentId, pat } =
      await setupProjectWithAgent();
    const identifier = projects[0]!.identifier;
    const auth = `Bearer ${pat.rawToken}`;

    for (let i = 1; i <= 6; i++) {
      await http()
        .post(workItemsPath(slug, identifier))
        .set('Authorization', auth)
        .send({})
        .expect(400);
    }

    const adminEmail = `loop-admin-${randomUUID().slice(0, 8)}@openplany.dev`;
    await createUser(e2e, adminEmail, { is_superuser: true });
    const adminCookie = await signInCookie(e2e, adminEmail);

    const personal = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .expect(200);
    const personalItem = personal.body.items[0] as {
      id: string;
      lastSeenAt: string | null;
      loopAlert: {
        patId: string;
        tokenPrefix: string;
        errorCode: string;
        route: string;
        trippedAt: string;
      } | null;
    };
    expect(personalItem.id).toBe(agentId);
    expect(personalItem.lastSeenAt).not.toBeNull();
    expect(personalItem.loopAlert).toMatchObject({
      patId: pat.patId,
      tokenPrefix: pat.tokenPrefix,
      errorCode: 'VALIDATION_ERROR',
    });
    expect(personalItem.loopAlert!.route).toContain('/work-items');

    const project = await http()
      .get(`/api/workspaces/${slug}/projects/${identifier}/ai-agents`)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(project.body.items[0]).toMatchObject({
      agentId,
      lastSeenAt: personalItem.lastSeenAt,
      loopAlert: personalItem.loopAlert,
    });

    const admin = await http()
      .get('/api/admin/ai-agents')
      .set('Cookie', adminCookie)
      .expect(200);
    const adminItem = (
      admin.body.items as {
        id: string;
        lastSeenAt: string | null;
        loopAlert: unknown;
      }[]
    ).find((item) => item.id === agentId);
    expect(adminItem).toBeDefined();
    expect(adminItem!.lastSeenAt).toBe(personalItem.lastSeenAt);
    expect(adminItem!.loopAlert).toEqual(personalItem.loopAlert);

    await http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens/${pat.patId}/revoke`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    // 0ms: the very next list call already shows loopAlert cleared.
    const personalAfter = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(personalAfter.body.items[0].loopAlert).toBeNull();

    const projectAfter = await http()
      .get(`/api/workspaces/${slug}/projects/${identifier}/ai-agents`)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(projectAfter.body.items[0].loopAlert).toBeNull();

    const adminAfter = await http()
      .get('/api/admin/ai-agents')
      .set('Cookie', adminCookie)
      .expect(200);
    const adminAfterItem = (
      adminAfter.body.items as { id: string; loopAlert: unknown }[]
    ).find((item) => item.id === agentId);
    expect(adminAfterItem!.loopAlert).toBeNull();
  });

  it('TC12: deactivating the looping agent clears loopAlert at 0ms on admin and owner lists', async () => {
    const { ownerCookie, slug, projects, agentId, pat } =
      await setupProjectWithAgent({ handle: 'loop.coder-2' });
    const identifier = projects[0]!.identifier;
    const auth = `Bearer ${pat.rawToken}`;

    for (let i = 1; i <= 6; i++) {
      await http()
        .post(workItemsPath(slug, identifier))
        .set('Authorization', auth)
        .send({})
        .expect(400);
    }
    expect(await redis.get(`e2e:pat:last_trip:${pat.patId}`)).not.toBeNull();

    const adminEmail = `loop-admin-${randomUUID().slice(0, 8)}@openplany.dev`;
    await createUser(e2e, adminEmail, { is_superuser: true });
    const adminCookie = await signInCookie(e2e, adminEmail);

    await http()
      .patch(`/api/admin/ai-agents/${agentId}/status`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);

    const adminAfter = await http()
      .get('/api/admin/ai-agents')
      .set('Cookie', adminCookie)
      .expect(200);
    const adminItem = (
      adminAfter.body.items as { id: string; loopAlert: unknown }[]
    ).find((item) => item.id === agentId);
    expect(adminItem!.loopAlert).toBeNull();

    const personalAfter = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(personalAfter.body.items[0].loopAlert).toBeNull();
  });

  it('TC13: route-template normalization groups 5 distinct URLs under one bounded key, and 3 400 + 3 409 do not false-trip', async () => {
    const identifiers = ['OP1', 'OP2', 'OP3', 'OP4', 'OP5'];
    const { ownerCookie, slug, projects, pat } = await setupProjectWithAgent({
      identifiers,
      handle: 'loop.coder-3',
    });
    const auth = `Bearer ${pat.rawToken}`;

    for (const project of projects) {
      const res = await http()
        .post(workItemsPath(slug, project.identifier))
        .set('Authorization', auth)
        .send({})
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    const errorKeys = await redis.keys(
      `e2e:pat:err:${pat.patId}:POST:*:VALIDATION_ERROR`,
    );
    expect(errorKeys).toHaveLength(1);
    expect(await redis.get(errorKeys[0]!)).toBe('5');
    expect(await redis.get(`e2e:pat:tripped:${pat.patId}`)).toBeNull();
    expect(await redis.get(`e2e:pat:last_trip:${pat.patId}`)).toBeNull();

    // Distinct error codes (3 x 400 + 3 x 409) stay below the per-key threshold.
    const secondAgentRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'loop.coder-4', displayName: 'Loop Coder 4' })
      .expect(201);
    const secondAgentId = secondAgentRes.body.id as string;
    await http()
      .put(
        `/api/users/me/ai-agents/${secondAgentId}/project-scopes/${projects[0]!.id}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);
    const ownerId = (
      await e2e.dataSource.query<{ owner_user_id: string }[]>(
        'SELECT owner_user_id FROM users WHERE id = $1',
        [secondAgentId],
      )
    )[0]!.owner_user_id;
    const pat2 = await seedPatFor(ownerId, secondAgentId);
    const auth2 = `Bearer ${pat2.rawToken}`;
    const path = workItemsPath(slug, projects[0]!.identifier);

    for (let i = 0; i < 3; i++) {
      await http().post(path).set('Authorization', auth2).send({}).expect(400);
    }
    const idempotencyKey = randomUUID();
    await http()
      .post(path)
      .set('Authorization', auth2)
      .send({ title: 'First work item', idempotencyKey })
      .expect(201);
    for (let i = 0; i < 3; i++) {
      const res = await http()
        .post(path)
        .set('Authorization', auth2)
        .send({ title: `Second title ${i}`, idempotencyKey })
        .expect(409);
      expect(res.body.code).toBe('WORK_ITEM_REQUEST_REUSED');
    }

    expect(await redis.get(`e2e:pat:tripped:${pat2.patId}`)).toBeNull();
    expect(await redis.get(`e2e:pat:last_trip:${pat2.patId}`)).toBeNull();
    const secondKeys = await redis.keys(`e2e:pat:err:${pat2.patId}:POST:*`);
    expect(secondKeys).toHaveLength(2);
    const counts = await Promise.all(secondKeys.map((key) => redis.get(key)));
    expect(counts.filter((count) => count === '3')).toHaveLength(2);
  });
});
