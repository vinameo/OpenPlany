import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { vi } from 'vitest';
import {
  DEFAULT_PROJECT_COVER,
  DEFAULT_PROJECT_ICON,
  DEFAULT_PROJECT_ICON_COLOR,
} from '@repo/contracts';
import { mintAgentPatSecret } from '../src/aiAgents/agentPatSecrets.js';
import { PatRedisShieldService } from '../src/aiAgents/patRedisShield.service.js';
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
}

describe('Per-PAT route rate-limit bucket isolation (TC10–TC11)', () => {
  let e2e: E2eApp;
  let redis: Redis;
  let shield: PatRedisShieldService;

  beforeAll(async () => {
    e2e = await createE2eApp();
    redis = e2e.app.get<Redis>(REDIS_CLIENT);
    shield = e2e.app.get(PatRedisShieldService);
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
       VALUES ($1, $2, 'Rate limit key', $3, $4, $5, now(), NULL, NULL, NULL)
       RETURNING id`,
      [
        agentId,
        ownerId,
        secret.tokenPrefix,
        secret.tokenHash,
        new Date(Date.now() + 30 * DAY_MS),
      ],
    );
    return { patId: rows[0]!.id, rawToken: secret.rawToken };
  }

  async function seedSponsorWithAgentAndPats() {
    const tag = randomUUID().slice(0, 8);
    const ownerEmail = `pat-rl-owner-${tag}@openplany.dev`;
    const ownerId = await createUser(e2e, ownerEmail, { is_superuser: true });
    const ownerCookie = await signInCookie(e2e, ownerEmail);
    const slug = `patrl-${tag}`;

    const wsRes = await http()
      .post('/api/workspaces')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ name: `Pat RL WS ${slug}`, slug, organizationSize: '2-10' })
      .expect(201);
    const workspaceId = wsRes.body.id as string;

    const projRes = await http()
      .post(`/api/workspaces/${slug}/projects`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Operations',
        identifier: 'OPS',
        description: '',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const projectId = projRes.body.project.id as string;

    const agentRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ handle: `rl.coder-${tag}`, displayName: 'Rate Limit Agent' })
      .expect(201);
    const agentId = agentRes.body.id as string;

    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    const pat1 = await seedPatFor(ownerId, agentId);
    const pat2 = await seedPatFor(ownerId, agentId);
    return {
      ownerId,
      ownerCookie,
      slug,
      workspaceId,
      projectId,
      agentId,
      pat1,
      pat2,
    };
  }

  it('TC10: exhausting 30 failed project lookups on PAT P1 blocks the 31st with 429 TOO_MANY_ATTEMPTS without throttling the sponsor cookie session or sibling PAT P2', async () => {
    const setup = await seedSponsorWithAgentAndPats();
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    try {
      for (let i = 0; i < 30; i += 1) {
        const res = await http()
          .get(`/api/workspaces/${setup.slug}/projects/NOPE`)
          .set('Authorization', `Bearer ${setup.pat1.rawToken}`)
          .expect(404);
        expect(res.body.code).toBe('PROJECT_NOT_FOUND');
      }

      const blocked = await http()
        .get(`/api/workspaces/${setup.slug}/projects/NOPE`)
        .set('Authorization', `Bearer ${setup.pat1.rawToken}`)
        .expect(429);
      expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');

      const rateLimitWarns = warnSpy.mock.calls.filter(([arg]) => {
        return (
          typeof arg === 'string' && arg.includes('project.lookup.rate_limited')
        );
      });
      expect(rateLimitWarns).toHaveLength(1);
      expect(rateLimitWarns[0]![0]).toContain(
        `workspaceId=${setup.workspaceId} userId=${setup.ownerId} agentUserId=${setup.agentId} patId=${setup.pat1.patId}`,
      );

      // Sponsoring employee's cookie session stays in its own untapped bucket.
      const sponsorAccessible = await http()
        .get(`/api/workspaces/${setup.slug}/projects/OPS`)
        .set('Cookie', setup.ownerCookie)
        .expect(200);
      expect(sponsorAccessible.body.project.id).toBe(setup.projectId);
      await http()
        .get(`/api/workspaces/${setup.slug}/projects/NOPE`)
        .set('Cookie', setup.ownerCookie)
        .expect(404);

      // Sibling PAT P2 stays unthrottled too.
      const siblingAccessible = await http()
        .get(`/api/workspaces/${setup.slug}/projects/OPS`)
        .set('Authorization', `Bearer ${setup.pat2.rawToken}`)
        .expect(200);
      expect(siblingAccessible.body.project.id).toBe(setup.projectId);
      await http()
        .get(`/api/workspaces/${setup.slug}/projects/NOPE`)
        .set('Authorization', `Bearer ${setup.pat2.rawToken}`)
        .expect(404);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('TC11: exhausting 120 work-item writes on PAT P1 blocks the 121st with 429 TOO_MANY_ATTEMPTS without throttling the sponsor cookie session or sibling PAT P2', async () => {
    const setup = await seedSponsorWithAgentAndPats();
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    try {
      for (let i = 1; i <= 120; i += 1) {
        await http()
          .post(`/api/workspaces/${setup.slug}/projects/OPS/work-items`)
          .set('Authorization', `Bearer ${setup.pat1.rawToken}`)
          .send({
            title: `Agent write ${i}`,
            description: '',
            idempotencyKey: randomUUID(),
          })
          .expect(201);
      }

      // The Redis PAT shield also caps a PAT at 120 requests / 60s at
      // SessionGuard (out of scope for this ticket). Clear its counter so
      // the 121st request reaches the route write limiter under test.
      await redis.del(shield.rateLimitKey(setup.pat1.patId));

      const blocked = await http()
        .post(`/api/workspaces/${setup.slug}/projects/OPS/work-items`)
        .set('Authorization', `Bearer ${setup.pat1.rawToken}`)
        .send({
          title: 'Agent write 121',
          description: '',
          idempotencyKey: randomUUID(),
        })
        .expect(429);
      expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');

      const rateLimitWarns = warnSpy.mock.calls.filter(([arg]) => {
        return (
          typeof arg === 'string' &&
          arg.includes('workspace.write.rate_limited')
        );
      });
      expect(rateLimitWarns).toHaveLength(1);
      expect(rateLimitWarns[0]![0]).toContain(
        `userId=${setup.ownerId} agentUserId=${setup.agentId} patId=${setup.pat1.patId} bucket=work_item_create`,
      );

      // Sponsor cookie write bucket was never consumed by PAT P1.
      const sponsorWrite = await http()
        .post(`/api/workspaces/${setup.slug}/projects/OPS/work-items`)
        .set('Cookie', setup.ownerCookie)
        .set('Origin', ORIGIN)
        .send({
          title: 'Sponsor write',
          description: '',
          idempotencyKey: randomUUID(),
        })
        .expect(201);
      expect(sponsorWrite.body.workItem.createdById).toBe(setup.ownerId);

      // Sibling PAT P2 keeps its own bucket and can still write.
      const siblingWrite = await http()
        .post(`/api/workspaces/${setup.slug}/projects/OPS/work-items`)
        .set('Authorization', `Bearer ${setup.pat2.rawToken}`)
        .send({
          title: 'Sibling PAT write',
          description: '',
          idempotencyKey: randomUUID(),
        })
        .expect(201);
      expect(siblingWrite.body.workItem.createdById).toBe(setup.agentId);
    } finally {
      warnSpy.mockRestore();
    }
  }, 60_000);
});
