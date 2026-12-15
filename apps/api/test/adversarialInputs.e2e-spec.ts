import { createHash } from 'node:crypto';
import request from 'supertest';
import {
  DEFAULT_PROJECT_COVER,
  DEFAULT_PROJECT_ICON,
  DEFAULT_PROJECT_ICON_COLOR,
  PROJECT_MEMBER_NOT_ADDABLE_MESSAGES,
} from '@repo/contracts';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  adversarialBodies,
  expectNoServerErrors,
} from './helpers/adversarialInputs.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  DEFAULT_E2E_PASSWORD,
  signInCookie,
} from './helpers/e2eUsers.js';

/**
 * Every JSON write endpoint answers malformed bodies with 4xx, never 500
 * (CLAUDE.md §8 design pass). A new write endpoint gets a case here.
 */

/** Below every per-user write limit, so each case reaches validation. */
const REQUESTS_PER_USER = 20;

describe('Adversarial inputs (e2e)', () => {
  let e2e: E2eApp;
  let userSeq = 0;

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

  async function newUser(opts: { instanceAdmin?: boolean } = {}) {
    userSeq += 1;
    const email = `adversary-${userSeq}@openplany.dev`;
    const id = await createUser(e2e, email, {
      is_superuser: opts.instanceAdmin ?? false,
    });
    return { id, email, cookie: await signInCookie(e2e, email) };
  }

  async function seedWorkspace() {
    const owner = await newUser({ instanceAdmin: true });
    const res = await http()
      .post('/api/workspaces')
      .set('Cookie', owner.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Adversarial',
        slug: 'adversarial',
        organizationSize: '2-10',
      })
      .expect(201);
    return { slug: res.body.slug as string, id: res.body.id as string, owner };
  }

  async function newWorkspaceAdmin(workspaceId: string) {
    const user = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'admin', true, now(), now(), now())`,
      [workspaceId, user.id],
    );
    return user;
  }

  /** A cookie that changes every REQUESTS_PER_USER requests. */
  function rotatingCookie(makeUser: () => Promise<{ cookie: string }>) {
    let cookie = '';
    return async (index: number) => {
      if (index % REQUESTS_PER_USER === 0) cookie = (await makeUser()).cookie;
      return cookie;
    };
  }

  it('POST /workspaces/:slug/projects', async () => {
    const ws = await seedWorkspace();
    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = {
      name: 'Web',
      identifier: 'WEB',
      description: 'Website',
      icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
      coverKey: DEFAULT_PROJECT_COVER,
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .post(`/api/workspaces/${ws.slug}/projects`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PATCH /workspaces/:slug/projects/:identifier', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const created = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Project Target',
        identifier: 'TGT',
        description: 'Initial',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = created.body.project.identifier as string;
    const projectId = created.body.project.id as string;

    const cookieFor = rotatingCookie(async () => {
      const u = await newWorkspaceAdmin(ws.id);
      await e2e.dataSource.query(
        `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, 'admin', 'project', true, now(), now())`,
        [projectId, ws.id, u.id],
      );
      return u;
    });

    const valid = {
      name: 'Updated Project',
      description: 'Updated description',
      icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
      coverKey: DEFAULT_PROJECT_COVER,
      timezone: 'UTC',
    };

    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(`/api/workspaces/${ws.slug}/projects/${identifier}`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PATCH /workspaces/:slug', async () => {
    const ws = await seedWorkspace();
    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = {
      name: 'Renamed',
      organizationSize: '2-10',
      timezone: 'UTC',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(`/api/workspaces/${ws.slug}`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('POST /workspaces/:slug/members', async () => {
    const ws = await seedWorkspace();
    const candidate = await newUser();
    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = { members: [{ userId: candidate.id, role: 'member' }] };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .post(`/api/workspaces/${ws.slug}/members`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('POST /workspaces', async () => {
    const admin = await newUser({ instanceAdmin: true });
    const valid = { name: 'Acme', slug: 'acme-team', organizationSize: '2-10' };
    await expectNoServerErrors(adversarialBodies(valid), (body) =>
      http()
        .post('/api/workspaces')
        .set('Cookie', admin.cookie)
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PATCH /users/me', async () => {
    const cookieFor = rotatingCookie(() => newUser());
    const valid = { firstName: 'An', lastName: 'Nguyen', displayName: 'An' };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch('/api/users/me')
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('POST /admin/users', async () => {
    const cookieFor = rotatingCookie(() => newUser({ instanceAdmin: true }));
    const valid = {
      firstName: 'Binh',
      lastName: 'Tran',
      displayName: 'Binh',
      email: 'binh@openplany.dev',
      password: 'Secret123!',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .post('/api/admin/users')
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PATCH /admin/users/:userId', async () => {
    const cookieFor = rotatingCookie(() => newUser({ instanceAdmin: true }));
    const target = await newUser();
    const valid = {
      expectedUpdatedAt: new Date().toISOString(),
      firstName: 'Binh',
      lastName: 'Tran',
      displayName: 'Binh',
      email: 'binh.updated@openplany.dev',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(`/api/admin/users/${target.id}`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PUT /admin/users/:userId/password', async () => {
    const cookieFor = rotatingCookie(() => newUser({ instanceAdmin: true }));
    const target = await newUser();
    const valid = {
      password: 'ValidPassword123!',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .put(`/api/admin/users/${target.id}/password`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PUT /admin/users/:userId/password (instance admin target, re-authentication)', async () => {
    const cookieFor = rotatingCookie(() => newUser({ instanceAdmin: true }));
    const target = await newUser({ instanceAdmin: true });
    const valid = {
      password: 'ValidPassword123!',
      actorPassword: DEFAULT_E2E_PASSWORD,
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .put(`/api/admin/users/${target.id}/password`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PATCH /admin/role-permissions', async () => {
    const cookieFor = rotatingCookie(() => newUser({ instanceAdmin: true }));
    const valid = {
      changes: [
        {
          scope: 'workspace',
          key: 'member',
          version: 1,
          permissions: ['workspace.settings.view'],
        },
      ],
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch('/api/admin/role-permissions')
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('POST /workspaces/:slug/projects/:identifier/members', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const created = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Project Members Target',
        identifier: 'PMT',
        description: 'Initial',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = created.body.project.identifier as string;
    const projectId = created.body.project.id as string;

    const cookieFor = rotatingCookie(async () => {
      const u = await newWorkspaceAdmin(ws.id);
      await e2e.dataSource.query(
        `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
         VALUES ($1, $2, $3, 'admin', 'project', true, now(), now(), now())`,
        [projectId, ws.id, u.id],
      );
      return u;
    });

    const targetUser = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [ws.id, targetUser.id],
    );

    const valid = { members: [{ userId: targetUser.id, role: 'contributor' }] };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .post(`/api/workspaces/${ws.slug}/projects/${identifier}/members`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('POST /workspaces/:slug/projects/:identifier/work-items', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const created = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Work Items Target',
        identifier: 'WIT',
        description: 'Initial',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = created.body.project.identifier as string;
    const projectId = created.body.project.id as string;

    const cookieFor = rotatingCookie(async () => {
      const u = await newWorkspaceAdmin(ws.id);
      await e2e.dataSource.query(
        `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
         VALUES ($1, $2, $3, 'contributor', 'project', true, now(), now(), now())`,
        [projectId, ws.id, u.id],
      );
      return u;
    });

    const valid = {
      title: 'Fix login',
      description: '## Steps',
      idempotencyKey: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .post(`/api/workspaces/${ws.slug}/projects/${identifier}/work-items`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );

    // Explicit API B4 rows 22 & 23: stateId adversarial validation
    const badStateIds = ['abc', null, 123, true, {}, []];
    for (const badStateId of badStateIds) {
      const res = await http()
        .post(`/api/workspaces/${ws.slug}/projects/${identifier}/work-items`)
        .set('Cookie', admin.cookie)
        .set('Origin', ORIGIN)
        .send({
          title: 'Adversarial stateId',
          description: 'Desc',
          idempotencyKey: crypto.randomUUID(),
          stateId: badStateId,
        });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.fields?.stateId).toBe('Choose a state from the list');
    }

    // API B4 row 23: stateId of deleted state, other project, or non-existent UUID -> 409 STATE_UNAVAILABLE
    const unavailableStateIds = [
      '00000000-0000-0000-0000-000000000000',
      crypto.randomUUID(),
    ];
    for (const unavailId of unavailableStateIds) {
      const res = await http()
        .post(`/api/workspaces/${ws.slug}/projects/${identifier}/work-items`)
        .set('Cookie', admin.cookie)
        .set('Origin', ORIGIN)
        .send({
          title: 'Unavailable stateId',
          description: 'Desc',
          idempotencyKey: crypto.randomUUID(),
          stateId: unavailId,
        });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('STATE_UNAVAILABLE');
    }

    // Explicit API B4 rows: priorityId adversarial validation (AC-09)
    const badPriorityIds = ['abc', '', null, 123, true, {}, []];
    for (const badPriorityId of badPriorityIds) {
      const res = await http()
        .post(`/api/workspaces/${ws.slug}/projects/${identifier}/work-items`)
        .set('Cookie', admin.cookie)
        .set('Origin', ORIGIN)
        .send({
          title: 'Adversarial priorityId',
          description: 'Desc',
          idempotencyKey: crypto.randomUUID(),
          priorityId: badPriorityId,
        });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.fields?.priorityId).toBe(
        'Choose a priority from the list',
      );
    }

    // Explicit API B4 row: unrecognized fields rejected by whitelist
    const resStrange = await http()
      .post(`/api/workspaces/${ws.slug}/projects/${identifier}/work-items`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        title: 'Strange fields',
        idempotencyKey: crypto.randomUUID(),
        priority: 'urgent',
        priorityKey: 'urgent',
      });
    expect(resStrange.status).toBe(400);
    expect(resStrange.body.code).toBe('VALIDATION_ERROR');

    // priorityId non-existent UUID -> 409 PRIORITY_UNAVAILABLE
    const unavailablePriorityIds = [
      '00000000-0000-0000-0000-000000000000',
      crypto.randomUUID(),
    ];
    for (const unavailId of unavailablePriorityIds) {
      const res = await http()
        .post(`/api/workspaces/${ws.slug}/projects/${identifier}/work-items`)
        .set('Cookie', admin.cookie)
        .set('Origin', ORIGIN)
        .send({
          title: 'Unavailable priorityId',
          description: 'Desc',
          idempotencyKey: crypto.randomUUID(),
          priorityId: unavailId,
        });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PRIORITY_UNAVAILABLE');
    }
  });

  it('POST /workspaces/:slug/projects/:identifier/states', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const created = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'States Target',
        identifier: 'STT',
        description: 'Initial',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = created.body.project.identifier as string;

    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = {
      name: 'Adversarial State',
      group: 'active',
      color: '#3E7BD6',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .post(`/api/workspaces/${ws.slug}/projects/${identifier}/states`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PATCH /workspaces/:slug/projects/:identifier/states/:stateId', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const createdProject = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'States Patch Target',
        identifier: 'SPT',
        description: 'Initial',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = createdProject.body.project.identifier as string;

    const createdState = await http()
      .post(`/api/workspaces/${ws.slug}/projects/${identifier}/states`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Initial State',
        group: 'planned',
        color: '#5B6B82',
      })
      .expect(201);
    const stateId = createdState.body.state.id as string;

    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = {
      name: 'Patched State',
      group: 'active',
      color: '#2F9E6E',
      confirmGroupChange: true,
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(
          `/api/workspaces/${ws.slug}/projects/${identifier}/states/${stateId}`,
        )
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('DELETE /workspaces/:slug/projects/:identifier/states/:stateId', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const createdProject = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'States Delete Target',
        identifier: 'SDT',
        description: 'Initial',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = createdProject.body.project.identifier as string;

    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));

    // Test malformed / adversarial query parameters
    const badQueries = [
      'replacementStateId=not-a-uuid',
      'replacementStateId=123',
      'replacementStateId=a&replacementStateId=b',
      'force=1',
      'unknownParam=value',
    ];

    for (let i = 0; i < badQueries.length; i++) {
      const q = badQueries[i];
      const res = await http()
        .delete(
          `/api/workspaces/${ws.slug}/projects/${identifier}/states/00000000-0000-0000-0000-000000000001?${q}`,
        )
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    // Test sending adversarial bodies on DELETE (should be ignored and never 5xx)
    const [defaultTodo] = await e2e.dataSource.query<{ id: string }[]>(
      `SELECT id FROM work_item_states WHERE default_key = 'todo'`,
    );

    await expectNoServerErrors(adversarialBodies({}), async (body, i) =>
      http()
        .delete(
          `/api/workspaces/${ws.slug}/projects/${identifier}/states/00000000-0000-0000-0000-000000000001?replacementStateId=${defaultTodo.id}`,
        )
        .set('Cookie', await cookieFor(i + badQueries.length))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('POST /workspaces/:slug/states', async () => {
    const ws = await seedWorkspace();
    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = {
      name: 'Adversarial Workspace State',
      group: 'active',
      color: '#3E7BD6',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .post(`/api/workspaces/${ws.slug}/states`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PATCH /workspaces/:slug/states/:stateId', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const createdState = await http()
      .post(`/api/workspaces/${ws.slug}/states`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Initial State',
        group: 'planned',
        color: '#5B6B82',
      })
      .expect(201);
    const stateId = createdState.body.state.id as string;

    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = {
      name: 'Patched State',
      group: 'active',
      color: '#2F9E6E',
      confirmGroupChange: true,
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(`/api/workspaces/${ws.slug}/states/${stateId}`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('DELETE /workspaces/:slug/states/:stateId', async () => {
    const ws = await seedWorkspace();
    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));

    const badQueries = [
      'replacementStateId=not-a-uuid',
      'replacementStateId=123',
      'replacementStateId=a&replacementStateId=b',
      'force=1',
      'unknownParam=value',
    ];

    for (let i = 0; i < badQueries.length; i++) {
      const q = badQueries[i];
      const res = await http()
        .delete(
          `/api/workspaces/${ws.slug}/states/00000000-0000-0000-0000-000000000001?${q}`,
        )
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    const [defaultTodo] = await e2e.dataSource.query<{ id: string }[]>(
      `SELECT id FROM work_item_states WHERE default_key = 'todo'`,
    );

    await expectNoServerErrors(adversarialBodies({}), async (body, i) =>
      http()
        .delete(
          `/api/workspaces/${ws.slug}/states/00000000-0000-0000-0000-000000000001?replacementStateId=${defaultTodo.id}`,
        )
        .set('Cookie', await cookieFor(i + badQueries.length))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('POST /workspaces/:slug/projects/:identifier/members role range and membership constraints (API B5)', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const created = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Role Constraint Target',
        identifier: 'RCT',
        description: 'Test',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = created.body.project.identifier as string;

    const memberUser = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [ws.id, memberUser.id],
    );

    const guestUser = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'guest', true, now(), now(), now())`,
      [ws.id, guestUser.id],
    );

    const otherWsAdmin = await newWorkspaceAdmin(ws.id);

    // 1. Member + role: 'viewer' -> 409 MEMBERS_NOT_ADDABLE, fields['members.0.role']
    const resMemberViewer = await http()
      .post(`/api/workspaces/${ws.slug}/projects/${identifier}/members`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ members: [{ userId: memberUser.id, role: 'viewer' }] })
      .expect(409);
    expect(resMemberViewer.body.code).toBe('MEMBERS_NOT_ADDABLE');
    expect(resMemberViewer.body.fields?.['members.0.role']).toBe(
      PROJECT_MEMBER_NOT_ADDABLE_MESSAGES.role_not_allowed,
    );

    // 2. Guest + role: 'commenter' -> 409 MEMBERS_NOT_ADDABLE, fields['members.0.role']
    const resGuestCommenter = await http()
      .post(`/api/workspaces/${ws.slug}/projects/${identifier}/members`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ members: [{ userId: guestUser.id, role: 'commenter' }] })
      .expect(409);
    expect(resGuestCommenter.body.code).toBe('MEMBERS_NOT_ADDABLE');
    expect(resGuestCommenter.body.fields?.['members.0.role']).toBe(
      PROJECT_MEMBER_NOT_ADDABLE_MESSAGES.role_not_allowed,
    );

    // 3. role: 'guest' (old key) -> 400
    await http()
      .post(`/api/workspaces/${ws.slug}/projects/${identifier}/members`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ members: [{ userId: memberUser.id, role: 'guest' }] })
      .expect(400);

    // 4. userId of Workspace Admin -> 409 MEMBERS_NOT_ADDABLE, fields['members.0.userId'] = workspace_admin
    const resWsAdmin = await http()
      .post(`/api/workspaces/${ws.slug}/projects/${identifier}/members`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ members: [{ userId: otherWsAdmin.id, role: 'contributor' }] })
      .expect(409);
    expect(resWsAdmin.body.code).toBe('MEMBERS_NOT_ADDABLE');
    expect(resWsAdmin.body.fields?.['members.0.userId']).toBe(
      PROJECT_MEMBER_NOT_ADDABLE_MESSAGES.workspace_admin,
    );
  });

  it('PATCH /workspaces/:slug/members/:userId', async () => {
    const ws = await seedWorkspace();
    const targetUser = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'guest', true, now(), now(), now())`,
      [ws.id, targetUser.id],
    );

    const cookieFor = rotatingCookie(() => newWorkspaceAdmin(ws.id));
    const valid = {
      fromRole: 'guest',
      role: 'member',
      projectRole: 'commenter',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(`/api/workspaces/${ws.slug}/members/${targetUser.id}`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );

    const admin = await newWorkspaceAdmin(ws.id);

    // Malformed userId
    const resBadUuid = await http()
      .patch(`/api/workspaces/${ws.slug}/members/not-a-uuid`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'guest', role: 'member' })
      .expect(400);
    expect(resBadUuid.body.code).toBe('VALIDATION_ERROR');
    expect(resBadUuid.body.fields?.userId).toBeDefined();

    // Unknown member
    const unknownUser = await newUser();
    const resUnknown = await http()
      .patch(`/api/workspaces/${ws.slug}/members/${unknownUser.id}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'guest', role: 'member' })
      .expect(404);
    expect(resUnknown.body.code).toBe('NOT_FOUND');

    // Self change forbidden
    const resSelf = await http()
      .patch(`/api/workspaces/${ws.slug}/members/${admin.id}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'admin', role: 'member' })
      .expect(403);
    expect(resSelf.body.code).toBe('FORBIDDEN');

    // Specific B5.2 inputs for PATCH
    const targetUser2 = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'guest', true, now(), now(), now())`,
      [ws.id, targetUser2.id],
    );

    await http()
      .patch(`/api/workspaces/${ws.slug}/members/${targetUser2.id}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'guest', role: 'member', projectRole: 'guest' })
      .expect(400);

    await http()
      .patch(`/api/workspaces/${ws.slug}/members/${targetUser2.id}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'guest', role: 'member', projectRole: 'Viewer' })
      .expect(400);

    await http()
      .patch(`/api/workspaces/${ws.slug}/members/${targetUser2.id}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'guest', role: 'member', projectRole: 123 })
      .expect(400);

    // projectRole: null is accepted (treated as omitted)
    await http()
      .patch(`/api/workspaces/${ws.slug}/members/${targetUser2.id}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'guest', role: 'member', projectRole: null })
      .expect(200);
  });

  it('GET /workspaces/:slug/members/:userId/role-change-preview (API B5.2)', async () => {
    const ws = await seedWorkspace();
    const targetUser = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'guest', true, now(), now(), now())`,
      [ws.id, targetUser.id],
    );
    const admin = await newWorkspaceAdmin(ws.id);

    // Missing role
    await http()
      .get(
        `/api/workspaces/${ws.slug}/members/${targetUser.id}/role-change-preview`,
      )
      .set('Cookie', admin.cookie)
      .expect(400);

    // Invalid role
    await http()
      .get(
        `/api/workspaces/${ws.slug}/members/${targetUser.id}/role-change-preview?role=xyz`,
      )
      .set('Cookie', admin.cookie)
      .expect(400);

    // Empty role
    await http()
      .get(
        `/api/workspaces/${ws.slug}/members/${targetUser.id}/role-change-preview?role=`,
      )
      .set('Cookie', admin.cookie)
      .expect(400);

    // Duplicate role
    await http()
      .get(
        `/api/workspaces/${ws.slug}/members/${targetUser.id}/role-change-preview?role=member&role=guest`,
      )
      .set('Cookie', admin.cookie)
      .expect(400);

    // Malformed userId
    await http()
      .get(
        `/api/workspaces/${ws.slug}/members/not-a-uuid/role-change-preview?role=member`,
      )
      .set('Cookie', admin.cookie)
      .expect(400);
  });

  it('PATCH /workspaces/:slug/projects/:identifier/members/:userId (API B3)', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const created = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Project Change Role Target',
        identifier: 'PCRT',
        description: 'Test',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const identifier = created.body.project.identifier as string;
    const projectId = created.body.project.id as string;

    const cookieFor = rotatingCookie(async () => {
      const u = await newWorkspaceAdmin(ws.id);
      await e2e.dataSource.query(
        `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
         VALUES ($1, $2, $3, 'admin', 'project', true, now(), now(), now())`,
        [projectId, ws.id, u.id],
      );
      return u;
    });

    const targetUser = await newUser();
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, 'member', true, now(), now(), now())`,
      [ws.id, targetUser.id],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, role_scope, is_active, created_at, updated_at, joined_at)
       VALUES ($1, $2, $3, 'commenter', 'project', true, now(), now(), now())`,
      [projectId, ws.id, targetUser.id],
    );

    const valid = { fromRole: 'commenter', role: 'contributor' };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(
          `/api/workspaces/${ws.slug}/projects/${identifier}/members/${targetUser.id}`,
        )
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );

    // Malformed userId
    const resBadUuid = await http()
      .patch(
        `/api/workspaces/${ws.slug}/projects/${identifier}/members/not-a-uuid`,
      )
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send(valid)
      .expect(400);
    expect(resBadUuid.body.code).toBe('VALIDATION_ERROR');
    expect(resBadUuid.body.fields?.userId).toBeDefined();

    // Specific B3 inputs
    await http()
      .patch(
        `/api/workspaces/${ws.slug}/projects/${identifier}/members/${targetUser.id}`,
      )
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'commenter', role: 'guest' })
      .expect(400);

    await http()
      .patch(
        `/api/workspaces/${ws.slug}/projects/${identifier}/members/${targetUser.id}`,
      )
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'commenter', role: 'Admin' })
      .expect(400);

    await http()
      .patch(
        `/api/workspaces/${ws.slug}/projects/${identifier}/members/${targetUser.id}`,
      )
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({ fromRole: 'commenter', role: 'contributor', unexpected: 'value' })
      .expect(400);
  });

  it('POST /auth/sign-in', async () => {
    const user = await newUser();
    const valid = { email: user.email, password: 'Secret123!' };
    await expectNoServerErrors(adversarialBodies(valid), (body) =>
      http()
        .post('/api/auth/sign-in')
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('PUT /users/me/password (AC-17)', async () => {
    let currentUser = await newUser();
    let count = 0;
    const valid = {
      currentPassword: DEFAULT_E2E_PASSWORD,
      newPassword: 'BrandNewSecret999!',
    };

    await expectNoServerErrors(adversarialBodies(valid), async (body) => {
      count++;
      if (count % 4 === 0) {
        currentUser = await newUser();
      }
      return http()
        .put('/api/users/me/password')
        .set('Cookie', currentUser.cookie)
        .set('Origin', ORIGIN)
        .send(body as object);
    });

    const invalidCases: Array<{ body: unknown; desc: string }> = [
      { body: {}, desc: 'empty object' },
      {
        body: { currentPassword: 12345, newPassword: 'BrandNewSecret999!' },
        desc: 'numeric current password',
      },
      {
        body: { currentPassword: '', newPassword: 'BrandNewSecret999!' },
        desc: 'empty current password',
      },
      {
        body: {
          currentPassword: 'a'.repeat(129),
          newPassword: 'BrandNewSecret999!',
        },
        desc: '129 char current password',
      },
      {
        body: { currentPassword: DEFAULT_E2E_PASSWORD, newPassword: 'short' },
        desc: 'short new password',
      },
      {
        body: {
          currentPassword: DEFAULT_E2E_PASSWORD,
          newPassword: 'a'.repeat(129),
        },
        desc: '129 char new password',
      },
      {
        body: {
          currentPassword: DEFAULT_E2E_PASSWORD,
          newPassword: DEFAULT_E2E_PASSWORD,
        },
        desc: 'newPassword === currentPassword',
      },
      {
        body: {
          currentPassword: DEFAULT_E2E_PASSWORD,
          newPassword: 'BrandNewSecret999!',
          extraField: 'bad',
        },
        desc: 'whitelist violation',
      },
    ];

    for (const testCase of invalidCases) {
      const user = await newUser();
      const res = await http()
        .put('/api/users/me/password')
        .set('Cookie', user.cookie)
        .set('Origin', ORIGIN)
        .send(testCase.body as object);

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);

      // Verify password was NOT changed: original password still works for sign in
      await http()
        .post('/api/auth/sign-in')
        .set('Origin', ORIGIN)
        .send({ email: user.email, password: DEFAULT_E2E_PASSWORD })
        .expect(200);
    }
  });

  it('runs adversarial inputs with Accept-Language: vi without 5xx', async () => {
    const user = await newUser();
    const valid = { email: user.email, password: 'Secret123!' };
    await expectNoServerErrors(adversarialBodies(valid), async (body) => {
      const res = await http()
        .post('/api/auth/sign-in')
        .set('Origin', ORIGIN)
        .set('Accept-Language', 'vi')
        .send(body as object);
      expect(res.headers['content-language']).toBe('vi');
      return res;
    });

    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const validProject = {
      name: 'Vi Project',
      identifier: 'VIP',
      description: 'Dự án',
      icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
      coverKey: DEFAULT_PROJECT_COVER,
    };
    await expectNoServerErrors(
      adversarialBodies(validProject).slice(0, 10),
      async (body) => {
        const res = await http()
          .post(`/api/workspaces/${ws.slug}/projects`)
          .set('Cookie', admin.cookie)
          .set('Origin', ORIGIN)
          .set('Accept-Language', 'vi')
          .send(body as object);
        expect(res.headers['content-language']).toBe('vi');
        return res;
      },
    );
  });

  it('TC28: POST /users/me/ai-agents', async () => {
    const cookieFor = rotatingCookie(() => newUser());
    let handleSeq = 0;
    const valid = {
      handle: 'adv.coder-1',
      displayName: 'Adversarial Agent',
    };
    await expectNoServerErrors(adversarialBodies(valid), async (body, i) => {
      const payload =
        typeof body === 'object' &&
        body !== null &&
        !Array.isArray(body) &&
        (body as Record<string, unknown>).handle === 'adv.coder-1'
          ? {
              ...(body as Record<string, unknown>),
              handle: `adv.coder-${++handleSeq}`,
            }
          : body;
      return http()
        .post('/api/users/me/ai-agents')
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(payload as object);
    });
  });

  it('TC28: PATCH /users/me/ai-agents/:agentId', async () => {
    const cookieFor = rotatingCookie(async () => {
      const owner = await newUser();
      const created = await http()
        .post('/api/users/me/ai-agents')
        .set('Cookie', owner.cookie)
        .set('Origin', ORIGIN)
        .send({
          handle: `patch-${userSeq}.coder-1`,
          displayName: 'Initial Name',
        })
        .expect(201);
      return {
        cookie: `${owner.cookie}::${created.body.id as string}`,
      };
    });

    const valid = {
      displayName: 'Updated Agent',
      isActive: true,
    };

    await expectNoServerErrors(adversarialBodies(valid), async (body, i) => {
      const [cookie, agentId] = (await cookieFor(i)).split('::');
      return http()
        .patch(`/api/users/me/ai-agents/${agentId}`)
        .set('Cookie', cookie!)
        .set('Origin', ORIGIN)
        .send(body as object);
    });
  });

  it('TC28: PUT /users/me/ai-agents/:agentId/project-scopes/:projectId', async () => {
    const ws = await seedWorkspace();
    const admin = await newWorkspaceAdmin(ws.id);
    const projRes = await http()
      .post(`/api/workspaces/${ws.slug}/projects`)
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Scope Adv',
        identifier: 'SCA',
        description: 'Scope Adv',
        icon: { name: DEFAULT_PROJECT_ICON, color: DEFAULT_PROJECT_ICON_COLOR },
        coverKey: DEFAULT_PROJECT_COVER,
      })
      .expect(201);
    const projectId = projRes.body.project.id as string;

    const cookieFor = rotatingCookie(async () => {
      const owner = await newWorkspaceAdmin(ws.id);
      const created = await http()
        .post('/api/users/me/ai-agents')
        .set('Cookie', owner.cookie)
        .set('Origin', ORIGIN)
        .send({
          handle: `scope-${userSeq}.coder-1`,
          displayName: 'Scope Agent',
        })
        .expect(201);
      return {
        cookie: `${owner.cookie}::${created.body.id as string}`,
      };
    });

    const valid = {
      scopedRole: 'contributor',
    };

    await expectNoServerErrors(adversarialBodies(valid), async (body, i) => {
      const [cookie, agentId] = (await cookieFor(i)).split('::');
      return http()
        .put(`/api/users/me/ai-agents/${agentId}/project-scopes/${projectId}`)
        .set('Cookie', cookie!)
        .set('Origin', ORIGIN)
        .send(body as object);
    });
  });

  it('TC28: PATCH /admin/ai-agents/:agentId/status', async () => {
    const sponsor = await newUser();
    const createdAgent = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', sponsor.cookie)
      .set('Origin', ORIGIN)
      .send({
        handle: 'adminadv.coder-1',
        displayName: 'Admin Adv Agent',
      })
      .expect(201);
    const agentId = createdAgent.body.id as string;

    const cookieFor = rotatingCookie(() => newUser({ instanceAdmin: true }));
    const valid = {
      isActive: false,
    };

    await expectNoServerErrors(adversarialBodies(valid), async (body, i) =>
      http()
        .patch(`/api/admin/ai-agents/${agentId}/status`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('TC06: POST /users/me/ai-agents/:agentId/tokens', async () => {
    // Each rotated user owns its own agent, so every case reaches validation
    // or the step-up confirmation, never a foreign-agent 404.
    const cookieFor = rotatingCookie(async () => {
      const owner = await newUser();
      const created = await http()
        .post('/api/users/me/ai-agents')
        .set('Cookie', owner.cookie)
        .set('Origin', ORIGIN)
        .send({
          handle: `pat-${userSeq}.coder-1`,
          displayName: 'Pat Adv Agent',
        })
        .expect(201);
      return { cookie: `${owner.cookie}::${created.body.id as string}` };
    });

    const valid = {
      name: 'MacBook M3',
      expiresInDays: 90,
      currentPassword: DEFAULT_E2E_PASSWORD,
    };

    await expectNoServerErrors(adversarialBodies(valid), async (body, i) => {
      const [cookie, agentId] = (await cookieFor(i)).split('::');
      return http()
        .post(`/api/users/me/ai-agents/${agentId}/tokens`)
        .set('Cookie', cookie!)
        .set('Origin', ORIGIN)
        .send(body as object);
    });
  });

  it('TC16: POST /users/me/ai-agents/:agentId/tokens/:tokenId/revoke', async () => {
    // Each rotated user owns its own agent and key, so every case reaches
    // the revoke path, never a foreign-agent 404.
    const cookieFor = rotatingCookie(async () => {
      const owner = await newUser();
      const created = await http()
        .post('/api/users/me/ai-agents')
        .set('Cookie', owner.cookie)
        .set('Origin', ORIGIN)
        .send({
          handle: `patrev-${userSeq}.coder-1`,
          displayName: 'Pat Revoke Adv Agent',
        })
        .expect(201);
      const agentId = created.body.id as string;
      const tokenId = crypto.randomUUID();
      await e2e.dataSource.query(
        `INSERT INTO personal_access_tokens
           (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at)
         VALUES ($1, $2, 'Adv key', $3, $4, now() + interval '30 days', now())`,
        [
          agentId,
          owner.id,
          'op_pat_advkey01',
          createHash('sha256').update(tokenId).digest('hex'),
        ],
      );
      return { cookie: `${owner.cookie}::${agentId}::${tokenId}` };
    });

    await expectNoServerErrors(adversarialBodies({}), async (body, i) => {
      const [cookie, agentId, tokenId] = (await cookieFor(i)).split('::');
      return http()
        .post(`/api/users/me/ai-agents/${agentId}/tokens/${tokenId}/revoke`)
        .set('Cookie', cookie!)
        .set('Origin', ORIGIN)
        .send(body as object);
    });
  });

  it('TC16: POST /admin/ai-agents/tokens/:tokenId/revoke', async () => {
    const sponsor = await newUser();
    const createdAgent = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', sponsor.cookie)
      .set('Origin', ORIGIN)
      .send({
        handle: 'patadminadv.coder-1',
        displayName: 'Pat Admin Adv Agent',
      })
      .expect(201);
    const tokenId = crypto.randomUUID();
    await e2e.dataSource.query(
      `INSERT INTO personal_access_tokens
         (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at)
       VALUES ($1, $2, 'Admin adv key', $3, $4, now() + interval '30 days', now())`,
      [
        createdAgent.body.id as string,
        sponsor.id,
        'op_pat_admin001',
        createHash('sha256').update(tokenId).digest('hex'),
      ],
    );

    // Rotating instance admins: each stays far below the admin write limit.
    const cookieFor = rotatingCookie(() => newUser({ instanceAdmin: true }));
    await expectNoServerErrors(adversarialBodies({}), async (body, i) =>
      http()
        .post(`/api/admin/ai-agents/tokens/${tokenId}/revoke`)
        .set('Cookie', await cookieFor(i))
        .set('Origin', ORIGIN)
        .send(body as object),
    );
  });

  it('TC16: GET /admin/ai-agents/tokens adversarial prefix queries never 5xx (TC15)', async () => {
    const admin = await newUser({ instanceAdmin: true });
    const badQueries = [
      'prefix=',
      'prefix=op_pat_',
      'prefix=op_pat_12',
      'prefix=op_pat_123456789',
      'prefix=op_pat_7%25',
      "prefix=op_pat_'--",
      'prefix=op_pat_7f&prefix=op_pat_7f',
      'prefix[]=op_pat_7f_x',
      'unknown=value',
    ];
    for (const q of badQueries) {
      const res = await http()
        .get(`/api/admin/ai-agents/tokens?${q}`)
        .set('Cookie', admin.cookie)
        .set('Origin', ORIGIN);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }

    // No prefix at all → 400, never a 5xx.
    const missing = await http()
      .get('/api/admin/ai-agents/tokens')
      .set('Cookie', admin.cookie)
      .set('Origin', ORIGIN);
    expect(missing.status).toBe(400);
  });
});
