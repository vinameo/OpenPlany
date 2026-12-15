import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  DEFAULT_PROJECT_COVER,
  DEFAULT_PROJECT_ICON,
  DEFAULT_PROJECT_ICON_COLOR,
} from '@repo/contracts';
import { mintAgentPatSecret } from '../src/aiAgents/agentPatSecrets.js';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  DEFAULT_E2E_PASSWORD,
  signInCookie,
} from './helpers/e2eUsers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface SeededPat {
  patId: string;
  rawToken: string;
  tokenHash: string;
  tokenPrefix: string;
}

describe('Dual Cookie/Bearer guard separation and @AllowAgentPat() firewall (TC06–TC10)', () => {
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

  async function seedPatFor(
    ownerId: string,
    agentId: string,
  ): Promise<SeededPat> {
    const secret = mintAgentPatSecret();
    const rows = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO personal_access_tokens
         (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at, revoked_at, revoked_by_id, revoke_reason)
       VALUES ($1, $2, 'Guard key', $3, $4, $5, now(), NULL, NULL, NULL)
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
      tokenHash: secret.tokenHash,
      tokenPrefix: secret.tokenPrefix,
    };
  }

  async function createWorkspace(adminCookie: string, slug: string) {
    const res = await http()
      .post('/api/workspaces')
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({ name: `WS ${slug}`, slug, organizationSize: '2-10' })
      .expect(201);
    return res.body.id as string;
  }

  async function createProject(
    adminCookie: string,
    slug: string,
    name: string,
    identifier: string,
  ) {
    const res = await http()
      .post(`/api/workspaces/${slug}/projects`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({
        name,
        identifier,
        description: '',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    return res.body.project.id as string;
  }

  async function createAgentForOwner(ownerCookie: string, handle: string) {
    const res = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ handle, displayName: 'Guard Agent' })
      .expect(201);
    return res.body.id as string;
  }

  async function enableScope(
    ownerCookie: string,
    agentId: string,
    projectId: string,
    scopedRole: string,
  ) {
    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole })
      .expect(200);
  }

  async function addWorkspaceMember(
    workspaceId: string,
    memberId: string,
    role = 'member',
  ) {
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, true, now(), now(), now())`,
      [workspaceId, memberId, role],
    );
  }

  async function addProjectMember(
    projectId: string,
    workspaceId: string,
    memberId: string,
    role = 'contributor',
  ) {
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, $4, 'project', true, now(), now(), now())`,
      [projectId, workspaceId, memberId, role],
    );
  }

  it('TC06: invalid or malformed Bearer PAT with a valid admin cookie returns 401 UNAUTHENTICATED with zero Set-Cookie and preserves the cookie', async () => {
    const adminEmail = `tc06-admin-${randomUUID().slice(0, 8)}@openplany.dev`;
    await createUser(e2e, adminEmail, { is_superuser: true });
    const adminCookie = await signInCookie(e2e, adminEmail);

    const validShapeUnknown = `op_pat_${'A'.repeat(43)}`;
    const authorizations = [
      'Basic abc',
      'Bearer op_pat_invalid',
      `Bearer op_pat_${'a'.repeat(42)}`,
      `Bearer op_pat_${'a'.repeat(44)}`,
      `Bearer ${validShapeUnknown}`,
    ];

    for (const authorization of authorizations) {
      const res = await http()
        .get('/api/workspaces')
        .set('Cookie', adminCookie)
        .set('Authorization', authorization)
        .expect(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
      expect(res.headers['set-cookie']).toBeUndefined();
    }

    const ok = await http()
      .get('/api/workspaces')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(ok.body.workspaces).toEqual([]);
  });

  it('TC07: valid Bearer PAT with an admin cookie runs strictly as the scoped child agent and attributes created work items to agent.id', async () => {
    const adminEmail = `tc07-admin-${randomUUID().slice(0, 8)}@openplany.dev`;
    const adminId = await createUser(e2e, adminEmail, { is_superuser: true });
    const adminCookie = await signInCookie(e2e, adminEmail);
    const slug = `tc07-${randomUUID().slice(0, 8)}`;
    const workspaceId = await createWorkspace(adminCookie, slug);
    const projectId = await createProject(
      adminCookie,
      slug,
      'Operations',
      'OPS',
    );

    const ownerEmail = `tc07-binh-${randomUUID().slice(0, 8)}@openplany.dev`;
    const ownerId = await createUser(e2e, ownerEmail);
    await addWorkspaceMember(workspaceId, ownerId, 'member');
    await addProjectMember(projectId, workspaceId, ownerId, 'contributor');
    const ownerCookie = await signInCookie(e2e, ownerEmail);
    const agentId = await createAgentForOwner(ownerCookie, 'binh.coder-1');
    await enableScope(ownerCookie, agentId, projectId, 'contributor');
    const pat = await seedPatFor(ownerId, agentId);

    const res = await http()
      .post(`/api/workspaces/${slug}/projects/OPS/work-items`)
      .set('Cookie', adminCookie)
      .set('Authorization', `Bearer ${pat.rawToken}`)
      .send({
        title: 'Agent fix',
        description: 'Created by the scoped agent',
        idempotencyKey: randomUUID(),
      })
      .expect(201);

    expect(res.body.workItem.createdById).toBe(agentId);
    expect(res.body.workItem.createdById).not.toBe(adminId);
    expect(res.body.workItem.createdById).not.toBe(ownerId);

    const rows = await e2e.dataSource.query<
      { created_by_id: string; updated_by_id: string | null }[]
    >('SELECT created_by_id, updated_by_id FROM work_items WHERE id = $1', [
      res.body.workItem.id as string,
    ]);
    expect(rows).toEqual([{ created_by_id: agentId, updated_by_id: agentId }]);
  });

  it('TC08: headerless cookie writes and Authorization-bearing /auth routes without Origin still fail with 403 ORIGIN_NOT_ALLOWED', async () => {
    const adminEmail = `tc08-admin-${randomUUID().slice(0, 8)}@openplany.dev`;
    await createUser(e2e, adminEmail, { is_superuser: true });
    const adminCookie = await signInCookie(e2e, adminEmail);
    const slug = `tc08-${randomUUID().slice(0, 8)}`;
    await createWorkspace(adminCookie, slug);
    await createProject(adminCookie, slug, 'Operations', 'OPS');

    const workItemRes = await http()
      .post(`/api/workspaces/${slug}/projects/OPS/work-items`)
      .set('Cookie', adminCookie)
      .send({
        title: 'No origin',
        description: '',
        idempotencyKey: randomUUID(),
      })
      .expect(403);
    expect(workItemRes.body.code).toBe('ORIGIN_NOT_ALLOWED');

    const signInRes = await http()
      .post('/api/auth/sign-in')
      .set('Authorization', 'Bearer op_pat_example')
      .send({ email: adminEmail, password: DEFAULT_E2E_PASSWORD })
      .expect(403);
    expect(signInRes.body.code).toBe('ORIGIN_NOT_ALLOWED');

    const signOutRes = await http()
      .post('/api/auth/sign-out')
      .set('Authorization', 'Bearer op_pat_example')
      .expect(403);
    expect(signOutRes.body.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('TC09: a valid PAT owned by an Instance admin and Workspace Admin is rejected with 403 AGENT_TOKEN_NOT_ALLOWED on admin, personal and destructive routes', async () => {
    const ownerEmail = `tc09-owner-${randomUUID().slice(0, 8)}@openplany.dev`;
    const ownerId = await createUser(e2e, ownerEmail, { is_superuser: true });
    const ownerCookie = await signInCookie(e2e, ownerEmail);
    const slug = `tc09-${randomUUID().slice(0, 8)}`;
    await createWorkspace(ownerCookie, slug);
    await createProject(ownerCookie, slug, 'Operations', 'OPS');
    const agentId = await createAgentForOwner(ownerCookie, 'admin.coder-1');
    const pat = await seedPatFor(ownerId, agentId);
    const auth = `Bearer ${pat.rawToken}`;

    const getRoutes = [
      '/api/admin/users',
      '/api/admin/ai-agents',
      '/api/users/me/ai-agents',
    ];
    for (const path of getRoutes) {
      const res = await http().get(path).set('Authorization', auth).expect(403);
      expect(res.body.code).toBe('AGENT_TOKEN_NOT_ALLOWED');
    }

    const postTokenRes = await http()
      .post(`/api/users/me/ai-agents/${agentId}/tokens`)
      .set('Authorization', auth)
      .set('Origin', ORIGIN)
      .send({
        name: 'Key',
        expiresInDays: 30,
        currentPassword: DEFAULT_E2E_PASSWORD,
      })
      .expect(403);
    expect(postTokenRes.body.code).toBe('AGENT_TOKEN_NOT_ALLOWED');

    const deleteProjectRes = await http()
      .delete(`/api/workspaces/${slug}/projects/OPS`)
      .set('Authorization', auth)
      .set('Origin', ORIGIN)
      .expect(403);
    expect(deleteProjectRes.body.code).toBe('AGENT_TOKEN_NOT_ALLOWED');

    const addMemberRes = await http()
      .post(`/api/workspaces/${slug}/projects/OPS/members`)
      .set('Authorization', auth)
      .set('Origin', ORIGIN)
      .send({ members: [] })
      .expect(403);
    expect(addMemberRes.body.code).toBe('AGENT_TOKEN_NOT_ALLOWED');

    const stateWriteRes = await http()
      .post(`/api/workspaces/${slug}/projects/OPS/states`)
      .set('Authorization', auth)
      .set('Origin', ORIGIN)
      .send({})
      .expect(403);
    expect(stateWriteRes.body.code).toBe('AGENT_TOKEN_NOT_ALLOWED');
  });

  it('TC10: a scoped PAT accesses OPS operational routes within MIN(owner, scopedRole) while SEC stays 403 FORBIDDEN', async () => {
    const ownerEmail = `tc10-owner-${randomUUID().slice(0, 8)}@openplany.dev`;
    const ownerId = await createUser(e2e, ownerEmail, { is_superuser: true });
    const ownerCookie = await signInCookie(e2e, ownerEmail);
    const slug = `tc10-${randomUUID().slice(0, 8)}`;
    await createWorkspace(ownerCookie, slug);
    const opsProjectId = await createProject(
      ownerCookie,
      slug,
      'Operations',
      'OPS',
    );
    await createProject(ownerCookie, slug, 'Security', 'SEC');
    const agentId = await createAgentForOwner(ownerCookie, 'binh.coder-1');
    await enableScope(ownerCookie, agentId, opsProjectId, 'viewer');
    const pat = await seedPatFor(ownerId, agentId);
    const auth = `Bearer ${pat.rawToken}`;

    await http()
      .get(`/api/workspaces/${slug}/projects/OPS`)
      .set('Authorization', auth)
      .expect(200);

    const viewerWrite = await http()
      .post(`/api/workspaces/${slug}/projects/OPS/work-items`)
      .set('Authorization', auth)
      .send({
        title: 'Viewer cannot create',
        description: '',
        idempotencyKey: randomUUID(),
      })
      .expect(403);
    expect(viewerWrite.body.code).toBe('FORBIDDEN');

    const secGet = await http()
      .get(`/api/workspaces/${slug}/projects/SEC`)
      .set('Authorization', auth)
      .expect(403);
    expect(secGet.body.code).toBe('FORBIDDEN');

    // Upgrade the agent's scoped role: the cached PAT is evicted at 0ms.
    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${opsProjectId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    const contributorWrite = await http()
      .post(`/api/workspaces/${slug}/projects/OPS/work-items`)
      .set('Authorization', auth)
      .send({
        title: 'Contributor creates',
        description: '',
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    expect(contributorWrite.body.workItem.createdById).toBe(agentId);
  });
});
