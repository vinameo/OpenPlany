import request from 'supertest';
import {
  DEFAULT_PROJECT_COVER,
  DEFAULT_PROJECT_ICON,
  DEFAULT_PROJECT_ICON_COLOR,
} from '@repo/contracts';
import { lockProjectForActor } from '../src/projects/access/lockProjectForActor.js';
import { ProjectAccessResolver } from '../src/projects/access/projectAccessResolver.js';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  signInCookie,
} from './helpers/e2eUsers.js';

describe('AI Agent Project Scopes, MIN Access Seam & Cascades (TC16, TC18–TC23)', () => {
  let e2e: E2eApp;
  let resolver: ProjectAccessResolver;

  beforeAll(async () => {
    e2e = await createE2eApp();
    resolver = e2e.app.get(ProjectAccessResolver);
  });

  beforeEach(async () => {
    await e2e.reset();
  });

  afterAll(async () => {
    await e2e.app.close();
  });

  const http = () => request(e2e.app.getHttpServer());

  async function seedWorkspaceAndProject(opts: {
    adminEmail: string;
    slug: string;
    identifier: string;
    name: string;
  }) {
    const adminId = await createUser(e2e, opts.adminEmail, {
      is_superuser: true,
    });
    const adminCookie = await signInCookie(e2e, opts.adminEmail);

    const wsRes = await http()
      .post('/api/workspaces')
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({
        name: `WS ${opts.slug}`,
        slug: opts.slug,
        organizationSize: '2-10',
      })
      .expect(201);

    const projRes = await http()
      .post(`/api/workspaces/${opts.slug}/projects`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({
        name: opts.name,
        identifier: opts.identifier,
        description: '',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);

    return {
      adminId,
      adminCookie,
      workspaceId: wsRes.body.id as string,
      workspaceSlug: opts.slug,
      projectId: projRes.body.project.id as string,
      projectIdentifier: opts.identifier,
    };
  }

  it('TC16, TC18, TC19, TC20: enforces owner role ceiling, cross-owner 404, and Project Admin block preservation on /project-scopes', async () => {
    const seed = await seedWorkspaceAndProject({
      adminEmail: 'ws-admin@openplany.dev',
      slug: 'ops-team',
      identifier: 'OPS',
      name: 'Operations',
    });

    const ownerId = await createUser(e2e, 'binh@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'binh@openplany.dev');
    const otherUserId = await createUser(e2e, 'other@openplany.dev');
    const otherCookie = await signInCookie(e2e, 'other@openplany.dev');
    void otherUserId;

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [seed.workspaceId, ownerId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'contributor', 'project', true, now(), now(), now())`,
      [seed.projectId, seed.workspaceId, ownerId],
    );

    const agentRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.coder-1', displayName: 'Binh Coder 1' })
      .expect(201);
    const agentId = agentRes.body.id as string;

    // TC16: Non-owner cannot view Employee A's project-scopes -> 404 AGENT_NOT_FOUND
    const crossGet = await http()
      .get(`/api/users/me/ai-agents/${agentId}/project-scopes`)
      .set('Cookie', otherCookie)
      .expect(404);
    expect(crossGet.body.code).toBe('AGENT_NOT_FOUND');

    // TC18: Owner (Contributor on OPS) enables agent with scopedRole: "commenter"
    const enabledRes = await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'commenter' })
      .expect(200);
    expect(enabledRes.body).toMatchObject({
      projectId: seed.projectId,
      projectIdentifier: 'OPS',
      ownerEffectiveRole: 'contributor',
      isEnabled: true,
      scopedRole: 'commenter',
      effectiveRole: 'commenter',
      blockedAt: null,
    });

    // Verify enabledProjectCount on GET /users/me/ai-agents reflects active scope
    const myAgents = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(myAgents.body.items[0].enabledProjectCount).toBe(1);

    // TC19: Demote owner to Commenter on OPS, then attempt PUT scopedRole: "contributor" -> 422 AGENT_SCOPE_EXCEEDS_OWNER_ROLE
    await e2e.dataSource.query(
      `UPDATE project_members SET role = 'commenter' WHERE project_id = $1 AND member_id = $2`,
      [seed.projectId, ownerId],
    );
    await e2e.dataSource.query(
      `DELETE FROM agent_project_scopes WHERE project_id = $1 AND agent_user_id = $2`,
      [seed.projectId, agentId],
    );

    const exceedRes = await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(422);
    expect(exceedRes.body.code).toBe('AGENT_SCOPE_EXCEEDS_OWNER_ROLE');

    const scopeAfterExceed = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM agent_project_scopes WHERE project_id = $1 AND agent_user_id = $2`,
      [seed.projectId, agentId],
    );
    expect(scopeAfterExceed[0]!.count).toBe(0);

    // Re-enable as Commenter, then simulate Project Admin blocking the scope (TC20)
    await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'commenter' })
      .expect(200);

    await e2e.dataSource.query(
      `UPDATE agent_project_scopes SET blocked_at = now(), blocked_by_id = $1 WHERE project_id = $2 AND agent_user_id = $3`,
      [seed.adminId, seed.projectId, agentId],
    );

    // TC20: Owner calls DELETE -> 200 OK keeping blocked_at != null and blocked_by_id intact
    const delRes = await http()
      .delete(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .expect(200);
    expect(delRes.body.isEnabled).toBe(false);
    expect(delRes.body.blockedAt).toBeTypeOf('string');

    const dbBlocked = await e2e.dataSource.query<
      {
        is_enabled: boolean;
        blocked_at: Date | null;
        blocked_by_id: string | null;
      }[]
    >(
      `SELECT is_enabled, blocked_at, blocked_by_id FROM agent_project_scopes WHERE project_id = $1 AND agent_user_id = $2`,
      [seed.projectId, agentId],
    );
    expect(dbBlocked[0]!.is_enabled).toBe(false);
    expect(dbBlocked[0]!.blocked_at).not.toBeNull();
    expect(dbBlocked[0]!.blocked_by_id).toBe(seed.adminId);

    // TC20: Subsequent PUT returns 403 AGENT_BLOCKED_BY_PROJECT_ADMIN
    const reEnableRes = await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'viewer' })
      .expect(403);
    expect(reEnableRes.body.code).toBe('AGENT_BLOCKED_BY_PROJECT_ADMIN');
  });

  it('TC21: ProjectAccessResolver and lockProjectForActor enforce MIN role, unscoped project denial, and active flags (incl. anonymised owner/agent)', async () => {
    const seed = await seedWorkspaceAndProject({
      adminEmail: 'admin-tc21@openplany.dev',
      slug: 'tc21-ws',
      identifier: 'OPS',
      name: 'Operations',
    });

    const secProjRes = await http()
      .post(`/api/workspaces/${seed.workspaceSlug}/projects`)
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Security',
        identifier: 'SEC',
        description: '',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const secProjectId = secProjRes.body.project.id as string;

    const ownerId = await createUser(e2e, 'owner-tc21@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'owner-tc21@openplany.dev');

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [seed.workspaceId, ownerId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'contributor', 'project', true, now(), now(), now()),
              ($4, $2, $3, 'admin', 'project', true, now(), now(), now())`,
      [seed.projectId, seed.workspaceId, ownerId, secProjectId],
    );

    const agentRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'owner.coder-1', displayName: 'Owner Coder 1' })
      .expect(201);
    const agentId = agentRes.body.id as string;

    const agentViewer = {
      workspaceId: seed.workspaceId,
      userId: ownerId,
      workspaceRole: 'member' as const,
      agentUserId: agentId,
    };

    // R1.1 (agentScopedRole < ownerEffectiveRole): Owner is Contributor on OPS, scopes agent down to Commenter
    await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'commenter' })
      .expect(200);

    const clampedWsList = await resolver.forWorkspace(agentViewer);
    expect(clampedWsList.projects.map((p) => p.project.identifier)).toEqual([
      'OPS',
    ]);
    expect(clampedWsList.projects[0]!.access.role).toBe('commenter');
    expect(clampedWsList.projects[0]!.access.permissions).toContain(
      'project.comments.create',
    );
    expect(clampedWsList.projects[0]!.access.permissions).not.toContain(
      'project.workitems.create',
    );
    expect(clampedWsList.projects[0]!.access.permissions).not.toContain(
      'project.members.manage',
    );

    const clampedForProject = await resolver.forProject({
      ...agentViewer,
      projectId: seed.projectId,
    });
    expect(clampedForProject).not.toBeNull();
    expect(clampedForProject!.access.role).toBe('commenter');
    expect(clampedForProject!.access.permissions).not.toContain(
      'project.workitems.create',
    );
    expect(clampedForProject!.access.permissions).not.toContain(
      'project.members.manage',
    );

    const clampedForIdentifier = await resolver.forIdentifier({
      ...agentViewer,
      identifier: 'OPS',
    });
    expect(clampedForIdentifier.kind).toBe('accessible');
    if (clampedForIdentifier.kind === 'accessible') {
      expect(clampedForIdentifier.project.access.role).toBe('commenter');
      expect(clampedForIdentifier.project.access.permissions).not.toContain(
        'project.workitems.create',
      );
      expect(clampedForIdentifier.project.access.permissions).not.toContain(
        'project.members.manage',
      );
    }

    await e2e.dataSource.transaction(async (manager) => {
      const clampedLock = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(clampedLock.kind).toBe('ok');
      if (clampedLock.kind === 'ok') {
        expect(clampedLock.access.role).toBe('commenter');
        expect(clampedLock.access.permissions).not.toContain(
          'project.workitems.create',
        );
        expect(clampedLock.access.permissions).not.toContain(
          'project.members.manage',
        );
      }
    });

    // Enable agent ONLY on OPS (scopedRole: 'contributor'), NOT on SEC
    await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    // SEC is forbidden across all ProjectAccessResolver methods & lockProjectForActor
    const wsList = await resolver.forWorkspace(agentViewer);
    expect(wsList.projects.map((p) => p.project.identifier)).toEqual(['OPS']);
    expect(wsList.projects[0]!.access.role).toBe('contributor');

    expect(
      await resolver.forProject({ ...agentViewer, projectId: secProjectId }),
    ).toBeNull();
    expect(
      await resolver.forIdentifier({ ...agentViewer, identifier: 'SEC' }),
    ).toEqual({ kind: 'forbidden', projectId: secProjectId });
    expect(
      await resolver.filterAccessible(agentViewer, [
        seed.projectId,
        secProjectId,
      ]),
    ).toEqual(new Set([seed.projectId]));

    await e2e.dataSource.transaction(async (manager) => {
      const secLocked = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: secProjectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(secLocked).toEqual({ kind: 'forbidden' });
    });

    // R1.2(a): Project Admin blocks enabled scope via POST .../block -> denied across resolver & lockProjectForActor
    await http()
      .post(
        `/api/workspaces/${seed.workspaceSlug}/projects/OPS/ai-agents/${agentId}/block`,
      )
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    expect(await resolver.forWorkspace(agentViewer)).toEqual({
      projects: [],
      total: 0,
    });
    expect(
      await resolver.forProject({ ...agentViewer, projectId: seed.projectId }),
    ).toBeNull();
    expect(
      await resolver.forIdentifier({ ...agentViewer, identifier: 'OPS' }),
    ).toEqual({ kind: 'forbidden', projectId: seed.projectId });
    expect(
      await resolver.filterAccessible(agentViewer, [seed.projectId]),
    ).toEqual(new Set());
    await e2e.dataSource.transaction(async (manager) => {
      const blockedLock = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(blockedLock).toEqual({ kind: 'forbidden' });
    });

    // Unblock restores access
    await http()
      .delete(
        `/api/workspaces/${seed.workspaceSlug}/projects/OPS/ai-agents/${agentId}/block`,
      )
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    // R1.2(b): Owner disables scope (isEnabled = false while blockedAt === null) -> denied across resolver & lockProjectForActor
    await http()
      .delete(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .expect(200);

    expect(await resolver.forWorkspace(agentViewer)).toEqual({
      projects: [],
      total: 0,
    });
    expect(
      await resolver.forProject({ ...agentViewer, projectId: seed.projectId }),
    ).toBeNull();
    expect(
      await resolver.forIdentifier({ ...agentViewer, identifier: 'OPS' }),
    ).toEqual({ kind: 'forbidden', projectId: seed.projectId });
    expect(
      await resolver.filterAccessible(agentViewer, [seed.projectId]),
    ).toEqual(new Set());
    await e2e.dataSource.transaction(async (manager) => {
      const disabledLock = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(disabledLock).toEqual({ kind: 'forbidden' });
    });

    // Re-enable as Contributor on OPS
    await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projectId}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    // R1.2(c): Deactivating human sponsor (owner.isActive = false while agent.isActive = true) immediately denies access
    await e2e.dataSource.query(
      `UPDATE users SET is_active = false WHERE id = $1`,
      [ownerId],
    );
    expect(await resolver.forWorkspace(agentViewer)).toEqual({
      projects: [],
      total: 0,
    });
    expect(
      await resolver.forProject({ ...agentViewer, projectId: seed.projectId }),
    ).toBeNull();
    expect(
      await resolver.forIdentifier({ ...agentViewer, identifier: 'OPS' }),
    ).toEqual({ kind: 'forbidden', projectId: seed.projectId });
    expect(
      await resolver.filterAccessible(agentViewer, [seed.projectId]),
    ).toEqual(new Set());
    await e2e.dataSource.transaction(async (manager) => {
      const inactiveOwnerLock = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(inactiveOwnerLock).toEqual({ kind: 'actor_inactive' });
    });
    await e2e.dataSource.query(
      `UPDATE users SET is_active = true WHERE id = $1`,
      [ownerId],
    );

    // Masked (anonymised) sponsor — masked_at set while is_active stays true —
    // must be denied across the whole seam because ACTIVE_USER includes
    // maskedAt IS NULL (projectAccessResolver.ts owner/agent lookups,
    // lockProjectForActor.ts actor lookup).
    await e2e.dataSource.query(
      `UPDATE users SET masked_at = now() WHERE id = $1`,
      [ownerId],
    );
    expect(await resolver.forWorkspace(agentViewer)).toEqual({
      projects: [],
      total: 0,
    });
    expect(
      await resolver.forProject({ ...agentViewer, projectId: seed.projectId }),
    ).toBeNull();
    expect(
      await resolver.forIdentifier({ ...agentViewer, identifier: 'OPS' }),
    ).toEqual({ kind: 'forbidden', projectId: seed.projectId });
    expect(
      await resolver.filterAccessible(agentViewer, [seed.projectId]),
    ).toEqual(new Set());
    await e2e.dataSource.transaction(async (manager) => {
      const maskedOwnerLock = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(maskedOwnerLock).toEqual({ kind: 'actor_inactive' });
    });
    await e2e.dataSource.query(
      `UPDATE users SET masked_at = NULL WHERE id = $1`,
      [ownerId],
    );

    // Masked (anonymised) agent — masked_at set while is_active stays true —
    // is denied identically (resolver exclusion + lockProjectForActor denial).
    await e2e.dataSource.query(
      `UPDATE users SET masked_at = now() WHERE id = $1`,
      [agentId],
    );
    expect(await resolver.forWorkspace(agentViewer)).toEqual({
      projects: [],
      total: 0,
    });
    expect(
      await resolver.forProject({ ...agentViewer, projectId: seed.projectId }),
    ).toBeNull();
    expect(
      await resolver.forIdentifier({ ...agentViewer, identifier: 'OPS' }),
    ).toEqual({ kind: 'forbidden', projectId: seed.projectId });
    expect(
      await resolver.filterAccessible(agentViewer, [seed.projectId]),
    ).toEqual(new Set());
    await e2e.dataSource.transaction(async (manager) => {
      const maskedAgentLock = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(maskedAgentLock).toEqual({ kind: 'actor_inactive' });
    });
    await e2e.dataSource.query(
      `UPDATE users SET masked_at = NULL WHERE id = $1`,
      [agentId],
    );

    // Demote owner's effective role on OPS to Viewer (via workspace Guest role clamp) -> clamps immediately to Viewer
    await e2e.dataSource.query(
      `UPDATE workspace_members SET role = 'guest' WHERE workspace_id = $1 AND member_id = $2`,
      [seed.workspaceId, ownerId],
    );
    await e2e.dataSource.query(
      `UPDATE project_members SET role = 'viewer' WHERE project_id = $1 AND member_id = $2`,
      [seed.projectId, ownerId],
    );

    const guestAgentViewer = {
      ...agentViewer,
      workspaceRole: 'guest' as const,
    };
    const clampedLookup = await resolver.forIdentifier({
      ...guestAgentViewer,
      identifier: 'OPS',
    });
    expect(clampedLookup.kind).toBe('accessible');
    if (clampedLookup.kind === 'accessible') {
      expect(clampedLookup.project.access.role).toBe('viewer');
    }

    await e2e.dataSource.transaction(async (manager) => {
      const opsLocked = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(opsLocked.kind).toBe('ok');
      if (opsLocked.kind === 'ok') {
        expect(opsLocked.access.role).toBe('viewer');
      }
    });

    // Deactivate agent -> immediately denied (actor_inactive / forbidden)
    await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);

    expect(
      await resolver.forIdentifier({ ...guestAgentViewer, identifier: 'OPS' }),
    ).toEqual({ kind: 'forbidden', projectId: seed.projectId });

    await e2e.dataSource.transaction(async (manager) => {
      const inactiveLocked = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projectId,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(inactiveLocked).toEqual({ kind: 'actor_inactive' });
    });
  });

  it('TC22 & TC23: Former project member loses agent scopes permanently on workspace demotion, preserving sibling owners/workspaces and blocking non-member PUT', async () => {
    const w1 = await seedWorkspaceAndProject({
      adminEmail: 'root-w1@openplany.dev',
      slug: 'ws-one',
      identifier: 'OPS',
      name: 'W1 Ops',
    });
    const w2 = await seedWorkspaceAndProject({
      adminEmail: 'root-w2@openplany.dev',
      slug: 'ws-two',
      identifier: 'APP',
      name: 'W2 App',
    });

    // User A: Member on W1/OPS first (so ProjectMember row exists), then promoted to Admin on W1, plus Member on W2/APP
    const userAId = await createUser(e2e, 'user-a-cascade@openplany.dev');
    const cookieA = await signInCookie(e2e, 'user-a-cascade@openplany.dev');

    // User B: Member on W1/OPS
    const userBId = await createUser(e2e, 'user-b-cascade@openplany.dev');
    const cookieB = await signInCookie(e2e, 'user-b-cascade@openplany.dev');

    // User C: non-member outsider
    await createUser(e2e, 'user-c-outsider@openplany.dev');
    const cookieC = await signInCookie(e2e, 'user-c-outsider@openplany.dev');

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now()),
              ($1, $3, 'member', true, now(), now(), now()),
              ($4, $2, 'member', true, now(), now(), now())`,
      [w1.workspaceId, userAId, userBId, w2.workspaceId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'contributor', 'project', true, now(), now(), now()),
              ($1, $2, $4, 'contributor', 'project', true, now(), now(), now()),
              ($5, $6, $3, 'contributor', 'project', true, now(), now(), now())`,
      [
        w1.projectId,
        w1.workspaceId,
        userAId,
        userBId,
        w2.projectId,
        w2.workspaceId,
      ],
    );

    const agentARes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ handle: 'usera.coder-1', displayName: 'User A Coder' })
      .expect(201);
    const agentAId = agentARes.body.id as string;

    const agentBRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookieB)
      .set('Origin', ORIGIN)
      .send({ handle: 'userb.coder-1', displayName: 'User B Coder' })
      .expect(201);
    const agentBId = agentBRes.body.id as string;

    const agentCRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookieC)
      .set('Origin', ORIGIN)
      .send({ handle: 'userc.coder-1', displayName: 'User C Coder' })
      .expect(201);
    const agentCId = agentCRes.body.id as string;

    // Enable User A's agent on W1/OPS and W2/APP, and User B's agent on W1/OPS
    await http()
      .put(`/api/users/me/ai-agents/${agentAId}/project-scopes/${w1.projectId}`)
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);
    await http()
      .put(`/api/users/me/ai-agents/${agentAId}/project-scopes/${w2.projectId}`)
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);
    await http()
      .put(`/api/users/me/ai-agents/${agentBId}/project-scopes/${w1.projectId}`)
      .set('Cookie', cookieB)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'contributor' })
      .expect(200);

    // TC23: Non-member User C calling PUT .../project-scopes/:opsId receives 403 with zero private-project data leaked
    const outsiderRes = await http()
      .put(`/api/users/me/ai-agents/${agentCId}/project-scopes/${w1.projectId}`)
      .set('Cookie', cookieC)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'viewer' })
      .expect(403);
    expect(outsiderRes.body.code).toBe('FORBIDDEN');
    expect(JSON.stringify(outsiderRes.body)).not.toContain('W1 Ops');

    // Promote User A in W1 to Admin (applied.role === null switches off ProjectMember row while keeping implicit Admin access)
    await http()
      .patch(`/api/workspaces/${w1.workspaceSlug}/members/${userAId}`)
      .set('Cookie', w1.adminCookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'member', role: 'admin' })
      .expect(200);

    // Demote User A in W1 from Admin -> Member (loses implicit project membership across W1!)
    await http()
      .patch(`/api/workspaces/${w1.workspaceSlug}/members/${userAId}`)
      .set('Cookie', w1.adminCookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'admin', role: 'member' })
      .expect(200);

    // TC22: User A's W1/OPS scope row is hard-deleted!
    const userAW1Scopes = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM agent_project_scopes WHERE workspace_id = $1 AND owner_user_id = $2`,
      [w1.workspaceId, userAId],
    );
    expect(userAW1Scopes[0]!.count).toBe(0);

    // TC23: User B's W1/OPS scope and User A's W2/APP scope stay 100% intact!
    const userBW1Scopes = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM agent_project_scopes WHERE workspace_id = $1 AND owner_user_id = $2`,
      [w1.workspaceId, userBId],
    );
    expect(userBW1Scopes[0]!.count).toBe(1);

    const userAW2Scopes = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM agent_project_scopes WHERE workspace_id = $1 AND owner_user_id = $2`,
      [w2.workspaceId, userAId],
    );
    expect(userAW2Scopes[0]!.count).toBe(1);

    // TC22: Re-add Former project member User A back to W1/OPS as Contributor -> clean slate (0 scopes restored!)
    await http()
      .post(
        `/api/workspaces/${w1.workspaceSlug}/projects/${w1.projectIdentifier}/members`,
      )
      .set('Cookie', w1.adminCookie)
      .set('Origin', ORIGIN)
      .send({
        members: [{ userId: userAId, role: 'contributor' }],
      })
      .expect(201);

    const userAW1AfterReadd = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM agent_project_scopes WHERE project_id = $1 AND owner_user_id = $2`,
      [w1.projectId, userAId],
    );
    expect(userAW1AfterReadd[0]!.count).toBe(0);

    const scopesListAfterReadd = await http()
      .get(`/api/users/me/ai-agents/${agentAId}/project-scopes`)
      .set('Cookie', cookieA)
      .expect(200);
    const opsItem = (
      scopesListAfterReadd.body.items as {
        projectId: string;
        isEnabled: boolean;
        effectiveRole: string | null;
      }[]
    ).find((i) => i.projectId === w1.projectId);
    expect(opsItem).toMatchObject({
      projectId: w1.projectId,
      isEnabled: false,
      effectiveRole: null,
    });
  });
});
