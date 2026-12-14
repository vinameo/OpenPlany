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

/**
 * Blocked agent scope retention (Change 0005, TC06, TC08–TC10): a Project
 * Admin block survives workspace demotions, former-member re-additions and
 * project soft-deletion (scope rows are only purged by a physical project
 * row deletion, which the app never performs).
 */
describe('Blocked agent scope retention across membership cascades (TC06, TC08–TC10)', () => {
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

  async function seedWorkspace(slug: string, identifiers: string[]) {
    const adminId = await createUser(e2e, `ws-admin-${slug}@openplany.dev`, {
      is_superuser: true,
    });
    const adminCookie = await signInCookie(
      e2e,
      `ws-admin-${slug}@openplany.dev`,
    );

    const wsRes = await http()
      .post('/api/workspaces')
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({
        name: `WS ${slug}`,
        slug,
        organizationSize: '2-10',
      })
      .expect(201);
    const workspaceId = wsRes.body.id as string;

    const projects: Record<string, string> = {};
    for (const identifier of identifiers) {
      const projRes = await http()
        .post(`/api/workspaces/${slug}/projects`)
        .set('Cookie', adminCookie)
        .set('Origin', ORIGIN)
        .send({
          name: `Project ${identifier}`,
          identifier,
          description: '',
          icon: {
            name: DEFAULT_PROJECT_ICON,
            color: DEFAULT_PROJECT_ICON_COLOR,
          },
          coverKey: DEFAULT_PROJECT_COVER,
        })
        .expect(201);
      projects[identifier] = projRes.body.project.id as string;
    }

    return { adminId, adminCookie, workspaceId, workspaceSlug: slug, projects };
  }

  async function createAgent(cookie: string, handle: string) {
    const res = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle, displayName: handle })
      .expect(201);
    return res.body.id as string;
  }

  async function scopeAgent(
    cookie: string,
    agentId: string,
    projectId: string,
    scopedRole = 'contributor',
  ) {
    await http()
      .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole })
      .expect(200);
  }

  async function blockAgent(
    adminCookie: string,
    slug: string,
    identifier: string,
    agentId: string,
  ) {
    await http()
      .post(
        `/api/workspaces/${slug}/projects/${identifier}/ai-agents/${agentId}/block`,
      )
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);
  }

  async function scopeRow(agentId: string, projectId: string) {
    const rows = await e2e.dataSource.query<
      {
        is_enabled: boolean;
        blocked_at: Date | null;
        blocked_by_id: string | null;
        scoped_role: string;
        updated_at: Date;
      }[]
    >(
      `SELECT is_enabled, blocked_at, blocked_by_id, scoped_role, updated_at FROM agent_project_scopes WHERE agent_user_id = $1 AND project_id = $2`,
      [agentId, projectId],
    );
    return rows[0] ?? null;
  }

  it('TC06: workspace demotion to implicit loss keeps the blocked row disabled, deletes unblocked rows, and the restored owner PUT answers 403 AGENT_BLOCKED_BY_PROJECT_ADMIN', async () => {
    const seed = await seedWorkspace('tc06-ws', ['OPS', 'SEC']);
    const ownerId = await createUser(e2e, 'tc06-owner@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'tc06-owner@openplany.dev');

    // Workspace admin role gives the owner implicit access to every project
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'admin', true, now(), now(), now())`,
      [seed.workspaceId, ownerId],
    );

    const agentId = await createAgent(ownerCookie, 'tc06.coder-1');
    await scopeAgent(ownerCookie, agentId, seed.projects.OPS!);
    await scopeAgent(ownerCookie, agentId, seed.projects.SEC!);

    await blockAgent(seed.adminCookie, seed.workspaceSlug, 'OPS', agentId);
    const blockedBefore = await scopeRow(agentId, seed.projects.OPS!);
    expect(blockedBefore).toMatchObject({
      is_enabled: true,
      blocked_by_id: seed.adminId,
    });

    // Demote admin -> member: loses implicit project access (lose_implicit)
    await http()
      .patch(`/api/workspaces/${seed.workspaceSlug}/members/${ownerId}`)
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'admin', role: 'member' })
      .expect(200);

    // Blocked row kept as disabled with its block intact; unblocked row gone
    const kept = await scopeRow(agentId, seed.projects.OPS!);
    expect(kept).not.toBeNull();
    expect(kept!.is_enabled).toBe(false);
    expect(kept!.blocked_at).toEqual(blockedBefore!.blocked_at);
    expect(kept!.blocked_by_id).toBe(seed.adminId);
    expect(kept!.scoped_role).toBe('contributor');
    expect(await scopeRow(agentId, seed.projects.SEC!)).toBeNull();

    // Restore: promotion back to admin must not touch the retained row
    await http()
      .patch(`/api/workspaces/${seed.workspaceSlug}/members/${ownerId}`)
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'member', role: 'admin' })
      .expect(200);
    expect(await scopeRow(agentId, seed.projects.OPS!)).toMatchObject({
      is_enabled: false,
      blocked_by_id: seed.adminId,
    });

    // The retained row makes the owner's PUT answer 403
    const putRes = await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projects.OPS}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'viewer' })
      .expect(403);
    expect(putRes.body.code).toBe('AGENT_BLOCKED_BY_PROJECT_ADMIN');
  });

  it('TC08: project former-member re-add keeps the blocked row, deletes the unblocked one, and the owner PUT answers 403 AGENT_BLOCKED_BY_PROJECT_ADMIN', async () => {
    const seed = await seedWorkspace('tc08-ws', ['OPS']);
    const ownerId = await createUser(e2e, 'tc08-owner@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'tc08-owner@openplany.dev');

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [seed.workspaceId, ownerId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'contributor', 'project', true, now(), now(), now())`,
      [seed.projects.OPS, seed.workspaceId, ownerId],
    );

    // Two agents of the same owner: one blocked, one unblocked, both on OPS
    const blockedAgentId = await createAgent(ownerCookie, 'tc08.coder-1');
    const plainAgentId = await createAgent(ownerCookie, 'tc08.reviewer-1');
    await scopeAgent(ownerCookie, blockedAgentId, seed.projects.OPS!);
    await scopeAgent(ownerCookie, plainAgentId, seed.projects.OPS!);
    await blockAgent(
      seed.adminCookie,
      seed.workspaceSlug,
      'OPS',
      blockedAgentId,
    );
    const blockedBefore = await scopeRow(blockedAgentId, seed.projects.OPS!);

    // Owner becomes a former project member (row inactive, as a demotion leaves it)
    await e2e.dataSource.query(
      `UPDATE project_members SET is_active = false WHERE project_id = $1 AND member_id = $2`,
      [seed.projects.OPS, ownerId],
    );

    // Re-add as a former member: the reactivated branch revokes per project
    await http()
      .post(`/api/workspaces/${seed.workspaceSlug}/projects/OPS/members`)
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .send({ members: [{ userId: ownerId, role: 'contributor' }] })
      .expect(201);

    const kept = await scopeRow(blockedAgentId, seed.projects.OPS!);
    expect(kept).not.toBeNull();
    expect(kept!.is_enabled).toBe(false);
    expect(kept!.blocked_at).toEqual(blockedBefore!.blocked_at);
    expect(kept!.blocked_by_id).toBe(seed.adminId);
    expect(kept!.scoped_role).toBe('contributor');
    expect(await scopeRow(plainAgentId, seed.projects.OPS!)).toBeNull();

    const putRes = await http()
      .put(
        `/api/users/me/ai-agents/${blockedAgentId}/project-scopes/${seed.projects.OPS}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'viewer' })
      .expect(403);
    expect(putRes.body.code).toBe('AGENT_BLOCKED_BY_PROJECT_ADMIN');
  });

  it('TC09: unblocking after re-add leaves the resolver forbidding until the owner PUTs the scope again', async () => {
    const seed = await seedWorkspace('tc09-ws', ['OPS']);
    const ownerId = await createUser(e2e, 'tc09-owner@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'tc09-owner@openplany.dev');

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [seed.workspaceId, ownerId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'admin', 'project', true, now(), now(), now())`,
      [seed.projects.OPS, seed.workspaceId, ownerId],
    );

    const agentId = await createAgent(ownerCookie, 'tc09.coder-1');
    await scopeAgent(ownerCookie, agentId, seed.projects.OPS!, 'commenter');
    await blockAgent(seed.adminCookie, seed.workspaceSlug, 'OPS', agentId);

    // Former member, then re-add: the retained blocked row disables access
    await e2e.dataSource.query(
      `UPDATE project_members SET is_active = false WHERE project_id = $1 AND member_id = $2`,
      [seed.projects.OPS, ownerId],
    );
    await http()
      .post(`/api/workspaces/${seed.workspaceSlug}/projects/OPS/members`)
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .send({ members: [{ userId: ownerId, role: 'admin' }] })
      .expect(201);

    const agentViewer = {
      workspaceId: seed.workspaceId,
      userId: ownerId,
      workspaceRole: 'member' as const,
      agentUserId: agentId,
    };

    // Unblock clears only the block; is_enabled stays false
    await http()
      .delete(
        `/api/workspaces/${seed.workspaceSlug}/projects/OPS/ai-agents/${agentId}/block`,
      )
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .expect(200);
    const afterUnblock = await scopeRow(agentId, seed.projects.OPS!);
    expect(afterUnblock).toMatchObject({ is_enabled: false });
    expect(afterUnblock!.blocked_at).toBeNull();

    // The resolver still forbids: no enabled unblocked scope exists
    expect(
      await resolver.forProject({
        ...agentViewer,
        projectId: seed.projects.OPS!,
      }),
    ).toBeNull();
    await e2e.dataSource.transaction(async (manager) => {
      const locked = await lockProjectForActor(manager, resolver, {
        workspaceId: seed.workspaceId,
        projectId: seed.projects.OPS!,
        actorId: ownerId,
        agentUserId: agentId,
        projectLock: 'pessimistic_read',
      });
      expect(locked).toEqual({ kind: 'forbidden' });
    });

    // The owner's PUT is what restores access
    await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projects.OPS}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'commenter' })
      .expect(200);

    const restored = await resolver.forProject({
      ...agentViewer,
      projectId: seed.projects.OPS!,
    });
    expect(restored).not.toBeNull();
    expect(restored!.access.role).toBe('commenter');
  });

  it('TC10: soft-deleting the project keeps the blocked row, denies the agent, and the owner PUT answers 404', async () => {
    const seed = await seedWorkspace('tc10-ws', ['OPS']);
    const ownerId = await createUser(e2e, 'tc10-owner@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'tc10-owner@openplany.dev');

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [seed.workspaceId, ownerId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'contributor', 'project', true, now(), now(), now())`,
      [seed.projects.OPS, seed.workspaceId, ownerId],
    );

    const agentId = await createAgent(ownerCookie, 'tc10.coder-1');
    await scopeAgent(ownerCookie, agentId, seed.projects.OPS!);
    await blockAgent(seed.adminCookie, seed.workspaceSlug, 'OPS', agentId);
    const before = await scopeRow(agentId, seed.projects.OPS!);
    expect(before).not.toBeNull();

    // While the project is live it stays in the owner's agent scope list
    const listBefore = await http()
      .get(`/api/users/me/ai-agents/${agentId}/project-scopes`)
      .set('Cookie', ownerCookie)
      .expect(200);
    const itemsBefore = listBefore.body.items as { projectId: string }[];
    expect(itemsBefore.some((i) => i.projectId === seed.projects.OPS)).toBe(
      true,
    );

    // Project deletion is soft (deleted_at): the scope row, block included,
    // is kept and ACTIVE_PROJECT filtering stops it granting anything.
    await http()
      .delete(`/api/workspaces/${seed.workspaceSlug}/projects/OPS`)
      .set('Cookie', seed.adminCookie)
      .set('Origin', ORIGIN)
      .expect(204);

    // The blocked row is unchanged, updated_at included
    expect(await scopeRow(agentId, seed.projects.OPS!)).toEqual(before);

    // The agent resolves the soft-deleted project as forbidden
    const agentViewer = {
      workspaceId: seed.workspaceId,
      userId: ownerId,
      workspaceRole: 'member' as const,
      agentUserId: agentId,
    };
    expect(
      await resolver.forProject({
        ...agentViewer,
        projectId: seed.projects.OPS!,
      }),
    ).toBeNull();

    // The project is absent from the agent's accessible list...
    const accessible = await resolver.forWorkspace(agentViewer);
    expect(
      accessible.projects.some((p) => p.project.id === seed.projects.OPS),
    ).toBe(false);
    expect(accessible.total).toBe(0);

    // ...and from the owner's agent scope list
    const listAfter = await http()
      .get(`/api/users/me/ai-agents/${agentId}/project-scopes`)
      .set('Cookie', ownerCookie)
      .expect(200);
    const itemsAfter = listAfter.body.items as { projectId: string }[];
    expect(itemsAfter.some((i) => i.projectId === seed.projects.OPS)).toBe(
      false,
    );

    // The owner's PUT answers the existing project-not-found 404
    const putRes = await http()
      .put(
        `/api/users/me/ai-agents/${agentId}/project-scopes/${seed.projects.OPS}`,
      )
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ scopedRole: 'viewer' })
      .expect(404);
    expect(putRes.body.code).toBe('PROJECT_NOT_FOUND');
  });
});
