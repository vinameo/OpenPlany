import request from 'supertest';
import {
  ADMIN_USERS_PAGE_SIZE,
  DEFAULT_PROJECT_COVER,
  DEFAULT_PROJECT_ICON,
  DEFAULT_PROJECT_ICON_COLOR,
} from '@repo/contracts';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  signInCookie,
} from './helpers/e2eUsers.js';

describe('Project AI Agents Block/Unblock & Instance Admin Directory (TC24–TC27)', () => {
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

  it('TC24 & TC25: lists scoped project AI agents (gating owner.email behind workspace.members.email.view and keeping human /members untouched) and enforces project.members.manage on block/unblock', async () => {
    const adminId = await createUser(e2e, 'proj-admin@openplany.dev', {
      is_superuser: true,
      displayName: 'Proj Admin',
    });
    const adminCookie = await signInCookie(e2e, 'proj-admin@openplany.dev');

    const wsRes = await http()
      .post('/api/workspaces')
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Governance WS',
        slug: 'gov-ws',
        organizationSize: '2-10',
      })
      .expect(201);
    const workspaceId = wsRes.body.id as string;

    const projRes = await http()
      .post('/api/workspaces/gov-ws/projects')
      .set('Cookie', adminCookie)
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

    // Grant workspace.members.email.view to workspace 'member' role and project.members.view to project 'viewer' role
    await e2e.dataSource.query(
      `INSERT INTO role_permissions (scope, role_key, permission_key)
       VALUES ('workspace', 'member', 'workspace.members.email.view'),
              ('project', 'viewer', 'project.members.view')
       ON CONFLICT DO NOTHING`,
    );

    // Sponsor (Member on workspace, Contributor on OPS)
    const sponsorId = await createUser(e2e, 'binh@openplany.dev', {
      displayName: 'Binh Sponsor',
    });
    const sponsorCookie = await signInCookie(e2e, 'binh@openplany.dev');

    // Guest viewer (Guest on workspace -> lacks workspace.members.email.view; Viewer on OPS -> holds project.members.view)
    const guestId = await createUser(e2e, 'guest@openplany.dev', {
      displayName: 'Guest Viewer',
    });
    const guestCookie = await signInCookie(e2e, 'guest@openplany.dev');

    // Non-project workspace member
    const outsiderMemberId = await createUser(
      e2e,
      'outsider-mem@openplany.dev',
    );
    const outsiderMemberCookie = await signInCookie(
      e2e,
      'outsider-mem@openplany.dev',
    );

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now()),
              ($1, $3, 'guest', true, now(), now(), now()),
              ($1, $4, 'member', true, now(), now(), now())`,
      [workspaceId, sponsorId, guestId, outsiderMemberId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'contributor', 'project', true, now(), now(), now()),
              ($1, $2, $4, 'viewer', 'project', true, now(), now(), now())`,
      [projectId, workspaceId, sponsorId, guestId],
    );

    // Sponsor creates @binh.coder-1 and enables on OPS
    const createdAgent = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', sponsorCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.coder-1', displayName: 'Binh Coder 1' })
      .expect(201);
    const agentId = createdAgent.body.id as string;

    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', sponsorCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    // TC24: Member with workspace.members.email.view sees owner.email
    const memberView = await http()
      .get('/api/workspaces/gov-ws/projects/OPS/ai-agents')
      .set('Cookie', sponsorCookie)
      .expect(200);
    expect(memberView.body.total).toBe(1);
    expect(memberView.body.items[0]).toMatchObject({
      agentId,
      handle: 'binh.coder-1',
      displayName: 'Binh Coder 1',
      effectiveRole: 'contributor',
      blockedAt: null,
      owner: {
        id: sponsorId,
        displayName: 'Binh Sponsor',
        email: 'binh@openplany.dev',
      },
    });

    // TC24 (Q1): Guest without workspace.members.email.view receives owner.email: null
    const guestView = await http()
      .get('/api/workspaces/gov-ws/projects/OPS/ai-agents')
      .set('Cookie', guestCookie)
      .expect(200);
    expect(guestView.body.total).toBe(1);
    expect(guestView.body.items[0].owner).toMatchObject({
      id: sponsorId,
      displayName: 'Binh Sponsor',
      email: null,
    });

    // TC24: Human /members total excludes bots (only sponsor + guest = 2 direct project members)
    const humanMembersRes = await http()
      .get('/api/workspaces/gov-ws/projects/OPS/members')
      .set('Cookie', adminCookie)
      .expect(200);
    const humanMemberIds = (
      humanMembersRes.body.members as { userId: string }[]
    ).map((m) => m.userId);
    expect(humanMemberIds).not.toContain(agentId);

    // TC24 regression: owner disables the scope (isEnabled = false while blockedAt stays null)
    // -> project GET still lists the row with isEnabled: false and effectiveRole: null
    await http()
      .delete(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', sponsorCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    const disabledView = await http()
      .get('/api/workspaces/gov-ws/projects/OPS/ai-agents')
      .set('Cookie', guestCookie)
      .expect(200);
    expect(disabledView.body.total).toBe(1);
    expect(disabledView.body.items[0]).toMatchObject({
      agentId,
      handle: 'binh.coder-1',
      isEnabled: false,
      effectiveRole: null,
      blockedAt: null,
    });

    // Re-enable so the block/unblock flow below starts from an enabled scope
    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', sponsorCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    // TC25: Contributor (lacking project.members.manage) and non-project workspace member cannot block/unblock -> 403
    await http()
      .post(`/api/workspaces/gov-ws/projects/OPS/ai-agents/${agentId}/block`)
      .set('Cookie', sponsorCookie)
      .set('Origin', ORIGIN)
      .expect(403);
    await http()
      .delete(`/api/workspaces/gov-ws/projects/OPS/ai-agents/${agentId}/block`)
      .set('Cookie', sponsorCookie)
      .set('Origin', ORIGIN)
      .expect(403);
    await http()
      .post(`/api/workspaces/gov-ws/projects/OPS/ai-agents/${agentId}/block`)
      .set('Cookie', outsiderMemberCookie)
      .set('Origin', ORIGIN)
      .expect(403);
    await http()
      .delete(`/api/workspaces/gov-ws/projects/OPS/ai-agents/${agentId}/block`)
      .set('Cookie', outsiderMemberCookie)
      .set('Origin', ORIGIN)
      .expect(403);

    // Verify blocked_at in DB remained null after forbidden attempts
    const unblockedDb = await e2e.dataSource.query<
      { blocked_at: Date | null }[]
    >(
      `SELECT blocked_at FROM agent_project_scopes WHERE project_id = $1 AND agent_user_id = $2`,
      [projectId, agentId],
    );
    expect(unblockedDb[0]!.blocked_at).toBeNull();

    // TC24: Project Admin (Workspace Admin) blocks then unblocks @binh.coder-1 (idempotent 200 OK)
    const blockedRes = await http()
      .post(`/api/workspaces/gov-ws/projects/OPS/ai-agents/${agentId}/block`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);
    expect(blockedRes.body.blockedAt).toBeTypeOf('string');
    expect(blockedRes.body.blockedById).toBe(adminId);
    expect(blockedRes.body.effectiveRole).toBeNull();

    // Repeat block is idempotent 200 OK
    await http()
      .post(`/api/workspaces/gov-ws/projects/OPS/ai-agents/${agentId}/block`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    // Unblock clears blockedAt and blockedById
    const unblockedRes = await http()
      .delete(`/api/workspaces/gov-ws/projects/OPS/ai-agents/${agentId}/block`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);
    expect(unblockedRes.body.blockedAt).toBeNull();
    expect(unblockedRes.body.blockedById).toBeNull();
    expect(unblockedRes.body.effectiveRole).toBe('contributor');
  });

  it('TC26 & TC27: lets Instance admin search and emergency-deactivate AI agents while rejecting regular users (403) and unauthenticated clients (401)', async () => {
    await createUser(e2e, 'inst-admin@openplany.dev', {
      is_superuser: true,
      displayName: 'Inst Admin',
    });
    const instAdminCookie = await signInCookie(e2e, 'inst-admin@openplany.dev');

    const employeeId = await createUser(e2e, 'binh@openplany.dev', {
      displayName: 'Binh Employee',
    });
    const employeeCookie = await signInCookie(e2e, 'binh@openplany.dev');

    const agent1 = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', employeeCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.coder-1', displayName: 'Binh Coder 1' })
      .expect(201);
    await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', employeeCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.reviewer-1', displayName: 'Binh Reviewer 1' })
      .expect(201);

    const agent1Id = agent1.body.id as string;

    // TC27: Unauthenticated client -> 401 UNAUTHENTICATED
    const unauthGet = await http().get('/api/admin/ai-agents').expect(401);
    expect(unauthGet.body.code).toBe('UNAUTHENTICATED');

    const unauthPatch = await http()
      .patch(`/api/admin/ai-agents/${agent1Id}/status`)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(401);
    expect(unauthPatch.body.code).toBe('UNAUTHENTICATED');

    // TC27: Regular employee -> 403 Forbidden
    const regGet = await http()
      .get('/api/admin/ai-agents')
      .set('Cookie', employeeCookie)
      .expect(403);
    expect(regGet.body.code).toBe('FORBIDDEN');

    const regPatch = await http()
      .patch(`/api/admin/ai-agents/${agent1Id}/status`)
      .set('Cookie', employeeCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(403);
    expect(regPatch.body.code).toBe('FORBIDDEN');

    // TC26: Active Instance admin searches and emergency-deactivates @binh.coder-1
    const searchRes = await http()
      .get('/api/admin/ai-agents')
      .query({ search: 'binh.coder', status: 'active' })
      .set('Cookie', instAdminCookie)
      .expect(200);

    expect(searchRes.body).toMatchObject({
      total: 1,
      page: 1,
      pageSize: ADMIN_USERS_PAGE_SIZE,
      items: [
        {
          id: agent1Id,
          handle: 'binh.coder-1',
          displayName: 'Binh Coder 1',
          isActive: true,
          owner: {
            id: employeeId,
            displayName: 'Binh Employee',
            email: 'binh@openplany.dev',
          },
        },
      ],
    });

    const deactivated = await http()
      .patch(`/api/admin/ai-agents/${agent1Id}/status`)
      .set('Cookie', instAdminCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);

    expect(deactivated.body).toMatchObject({
      id: agent1Id,
      handle: 'binh.coder-1',
      isActive: false,
    });

    const dbState = await e2e.dataSource.query<{ is_active: boolean }[]>(
      `SELECT is_active FROM users WHERE id = $1`,
      [agent1Id],
    );
    expect(dbState[0]!.is_active).toBe(false);

    // Filter by status=inactive now returns @binh.coder-1
    const inactiveList = await http()
      .get('/api/admin/ai-agents')
      .query({ status: 'inactive' })
      .set('Cookie', instAdminCookie)
      .expect(200);
    expect(inactiveList.body.total).toBe(1);
    expect(inactiveList.body.items[0].id).toBe(agent1Id);
  });
});
