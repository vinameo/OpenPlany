import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import { MIGRATIONS } from './e2eGlobalSetup.js';
import { e2eEnv } from './e2eEnv.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN,
  signInCookie,
} from './helpers/e2eUsers.js';
import { insertWorkItem, undoUntil } from './helpers/e2eWorkItems.js';
import { DEFAULT_PRIORITIES, PROJECT_ROLE_RANK } from '@repo/contracts';
import { DEFAULT_PROJECT_ACCESS_POLICIES } from '@repo/contracts/testing';
import { MIGRATION_PROJECT_ROLE_RANK } from '../src/database/migrations/1791610200000-ApplyProjectAccessPolicies.js';
import { EnableUnaccent1791610400000 } from '../src/database/migrations/1791610400000-EnableUnaccent.js';
import { CreateWorkItems1791610500000 } from '../src/database/migrations/1791610500000-CreateWorkItems.js';
import { CreateWorkItemStates1791610600000 } from '../src/database/migrations/1791610600000-CreateWorkItemStates.js';
import { CreateWorkItemPriorities1791610700000 } from '../src/database/migrations/1791610700000-CreateWorkItemPriorities.js';
import { AddHumanSponsoredAiAgents1791610800000 } from '../src/database/migrations/1791610800000-AddHumanSponsoredAiAgents.js';
import { AddAdminAgentHold1791610900000 } from '../src/database/migrations/1791610900000-AddAdminAgentHold.js';
import { CreatePersonalAccessTokens1791611000000 } from '../src/database/migrations/1791611000000-CreatePersonalAccessTokens.js';

/**
 * Migrations meet real data (CLAUDE.md §8 design pass): the newest migrations
 * are reverted one by one and re-applied over a database that holds the
 * awkward but legal rows production will have. After each down() the schema
 * must equal a fresh database built up to that version, and the final schema
 * must equal the start. A new migration is the newest one, so it is covered.
 * The window must keep ApplyProjectAccessPolicies inside it: the row
 * assertions below re-verify its policy application after the re-apply.
 */
const ROUNDTRIP_COUNT = 9;

const MIGRATIONS_DIR = join(import.meta.dirname, '../src/database/migrations');

async function schemaSnapshot(ds: DataSource): Promise<unknown> {
  const columns: unknown = await ds.query(`
    SELECT table_name, column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name <> 'typeorm_migrations'
    ORDER BY table_name, column_name`);
  const indexes: unknown = await ds.query(`
    SELECT indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' ORDER BY indexname`);
  const constraints: unknown = await ds.query(`
    SELECT conrelid::regclass::text AS table_name, conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace
    ORDER BY table_name, conname`);
  const extensions: unknown = await ds.query(`
    SELECT extname FROM pg_extension
    WHERE extname <> 'uuid-ossp'
    ORDER BY extname`);
  return { columns, indexes, constraints, extensions };
}

/** Schema of a fresh database at each of the last `count` + 1 versions, oldest first. */
async function referenceSchemas(count: number): Promise<unknown[]> {
  const url = new URL(e2eEnv().DATABASE_URL);
  const refDb = `${url.pathname.slice(1)}_migref`;
  if (!/^[a-z0-9_]+$/.test(refDb)) {
    throw new Error(`Refusing to create database "${refDb}"`);
  }
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new DataSource({ type: 'postgres', url: adminUrl.toString() });
  await admin.initialize();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${refDb}`);
    await admin.query(`CREATE DATABASE ${refDb}`);
    const refUrl = new URL(url);
    refUrl.pathname = `/${refDb}`;
    const schemas: unknown[] = [];
    for (let k = MIGRATIONS.length - count; k <= MIGRATIONS.length; k += 1) {
      const ds = new DataSource({
        type: 'postgres',
        url: refUrl.toString(),
        migrations: MIGRATIONS.slice(0, k),
        migrationsTableName: 'typeorm_migrations',
      });
      await ds.initialize();
      try {
        await ds.runMigrations({ transaction: 'each' });
        schemas.push(await schemaSnapshot(ds));
      } finally {
        await ds.destroy();
      }
    }
    return schemas;
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${refDb}`);
    await admin.destroy();
  }
}

describe('Migrations (e2e)', () => {
  let e2e: E2eApp;
  let migrationsDs: DataSource;

  beforeAll(async () => {
    e2e = await createE2eApp();
    migrationsDs = new DataSource({
      type: 'postgres',
      url: e2eEnv().DATABASE_URL,
      migrations: MIGRATIONS,
      migrationsTableName: 'typeorm_migrations',
    });
    await migrationsDs.initialize();
  });

  beforeEach(async () => {
    await e2e.reset();
  });

  afterAll(async () => {
    await migrationsDs.destroy();
    await e2e.app.close();
  });

  it('registers every migration file for the e2e database', () => {
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => f.replace(/\.ts$/, ''))
      .sort();
    const registered = MIGRATIONS.map((m) => {
      const name = new m().name;
      if (name === undefined) throw new Error(`${m.name} has no name`);
      // ClassName1791607000000 -> 1791607000000-ClassName
      const match = /^(.*?)(\d{13})$/.exec(name);
      return match ? `${match[2]}-${match[1]}` : name;
    }).sort();
    expect(registered).toEqual(files);
  });

  it(`reverts the newest ${ROUNDTRIP_COUNT} migrations one by one over realistic data, each down() matching a fresh database, then re-applies them`, async () => {
    // Awkward but legal rows: deactivated account, former member, role
    // history, soft-deleted project, project membership.
    const ownerId = await createUser(e2e, 'owner-mig@openplany.dev', {
      is_superuser: true,
    });
    const formerId = await createUser(e2e, 'former-mig@openplany.dev');
    await createUser(e2e, 'off-mig@openplany.dev', { is_active: false });
    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'owner-mig@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({ name: 'Mig', slug: 'mig', organizationSize: '2-10' })
      .expect(201);
    const ws = { id: created.body.id as string };
    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active)
       VALUES ($1, $2, 'member', false)`,
      [ws.id, formerId],
    );
    const [active] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Web', 'WEB', 'square-check', '#868E96', 'cover-01', 'Asia/Tokyo') RETURNING id`,
      [ws.id],
    );
    await e2e.dataSource.query(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, deleted_at)
       VALUES ($1, 'Web', 'OLD', 'square-check', '#868E96', 'cover-01', now())`,
      [ws.id],
    );
    const guestId = await createUser(e2e, 'guest-mig@openplany.dev');
    const memberViewerId = await createUser(e2e, 'mem-view-mig@openplany.dev');
    const memberContribId = await createUser(
      e2e,
      'mem-contrib-mig@openplany.dev',
    );
    const formerAdminId = await createUser(
      e2e,
      'former-admin-mig@openplany.dev',
    );

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active)
       VALUES ($1, $2, 'guest', true),
              ($1, $3, 'member', true),
              ($1, $4, 'member', true),
              ($1, $5, 'admin', false)`,
      [ws.id, guestId, memberViewerId, memberContribId, formerAdminId],
    );

    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, is_active)
       VALUES ($1, $2, $3, 'admin', true),
              ($1, $2, $4, 'contributor', false),
              ($1, $2, $5, 'contributor', true),
              ($1, $2, $6, 'viewer', true),
              ($1, $2, $7, 'contributor', true),
              ($1, $2, $8, 'admin', true)`,
      [
        active!.id,
        ws.id,
        ownerId,
        formerId,
        guestId,
        memberViewerId,
        memberContribId,
        formerAdminId,
      ],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_member_role_history (workspace_id, project_id, member_id, from_role, to_role, change_type, actor_id)
       VALUES ($1, $2, $3, NULL, 'admin', 'project_created', $3)`,
      [ws.id, active!.id, ownerId],
    );
    await e2e.dataSource.query(
      `INSERT INTO role_permission_history (scope, role_key, permission_key, change_type, actor_id, request_id)
       VALUES ('project', 'viewer', 'project.workitems.view', 'granted', $1, 'req-viewer-1')`,
      [ownerId],
    );

    // Realistic state rows: workspace level, project level, soft-deleted project state
    await e2e.dataSource.query(
      `INSERT INTO work_item_states (level, workspace_id, name, state_group, color, created_at, updated_at)
       VALUES ('workspace', $1, 'QA', 'active', '#E08A1E', now(), now())`,
      [ws.id],
    );
    const [prjState] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO work_item_states (level, workspace_id, project_id, name, state_group, color, created_at, updated_at)
       VALUES ('project', $1, $2, 'Review', 'active', '#3E7BD6', now(), now()) RETURNING id`,
      [ws.id, active!.id],
    );
    await e2e.dataSource.query(
      `INSERT INTO work_item_states (level, workspace_id, project_id, name, state_group, color, created_at, updated_at, deleted_at)
       VALUES ('project', $1, $2, 'Old Review', 'active', '#B05A5A', now(), now(), now())`,
      [ws.id, active!.id],
    );

    // Realistic permission grant: instance admin granted workspace.states.manage to member
    await e2e.dataSource.query(
      `INSERT INTO role_permissions (scope, role_key, permission_key, created_at)
       VALUES ('workspace', 'member', 'workspace.states.manage', now())`,
    );
    await e2e.dataSource.query(
      `INSERT INTO role_permission_history (scope, role_key, permission_key, change_type, actor_id, request_id, created_at)
       VALUES ('workspace', 'member', 'workspace.states.manage', 'granted', $1, 'req-grant-states-1', now())`,
      [ownerId],
    );

    await insertWorkItem(e2e.dataSource, {
      workspaceId: ws.id,
      projectId: active!.id,
      number: 1,
      title: 'Initial work item',
      description: '## Notes',
      createdById: ownerId,
      stateId: prjState!.id,
    });

    // Realistic child AI agent and agent_project_scopes rows (Change 0001, TC17)
    const [childAgent] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
       VALUES ('!bot-unusable', 'mem.coder-1', NULL, 'Member Coder 1', true, true, true, $1)
       RETURNING id`,
      [memberContribId],
    );
    const [blockedAgent] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
       VALUES ('!bot-unusable', 'mem.reviewer-1', NULL, 'Member Reviewer 1', false, true, true, $1)
       RETURNING id`,
      [memberContribId],
    );
    await e2e.dataSource.query(
      `INSERT INTO agent_project_scopes (workspace_id, project_id, agent_user_id, owner_user_id, scoped_role, is_enabled)
       VALUES ($1, $2, $3, $4, 'contributor', true)`,
      [ws.id, active!.id, childAgent!.id, memberContribId],
    );
    await e2e.dataSource.query(
      `INSERT INTO agent_project_scopes (workspace_id, project_id, agent_user_id, owner_user_id, scoped_role, is_enabled, blocked_at, blocked_by_id)
       VALUES ($1, $2, $3, $4, 'commenter', false, now(), $5)`,
      [ws.id, active!.id, blockedAgent!.id, memberContribId, ownerId],
    );

    // Realistic personal_access_tokens rows (Change 0002, TC11): one active,
    // one revoked, one expired, so down() of CreatePersonalAccessTokens runs
    // over seeded rows.
    await e2e.dataSource.query(
      `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at)
       VALUES ($1, $2, 'Active key', 'op_pat_active01', repeat('a1', 32), now() + interval '30 days')`,
      [childAgent!.id, memberContribId],
    );
    await e2e.dataSource.query(
      `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, revoked_at, revoked_by_id, revoke_reason)
       VALUES ($1, $2, 'Revoked key', 'op_pat_revoked1', repeat('b2', 32), now() + interval '30 days', now() - interval '1 day', $2, 'owner_revoked')`,
      [childAgent!.id, memberContribId],
    );
    await e2e.dataSource.query(
      `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at)
       VALUES ($1, $2, 'Expired key', 'op_pat_expired1', repeat('c3', 32), now() - interval '10 days', now() - interval '40 days')`,
      [blockedAgent!.id, memberContribId],
    );

    // reference[i] = schema of a fresh database with the newest
    // ROUNDTRIP_COUNT - i migrations not yet applied.
    const reference = await referenceSchemas(ROUNDTRIP_COUNT);
    const before = await schemaSnapshot(migrationsDs);
    expect(before, 'the e2e database is at the latest migration').toEqual(
      reference[ROUNDTRIP_COUNT],
    );
    try {
      for (let i = 1; i <= ROUNDTRIP_COUNT; i += 1) {
        await migrationsDs.undoLastMigration({ transaction: 'each' });
        const name = MIGRATIONS[MIGRATIONS.length - i]!.name;
        expect(
          await schemaSnapshot(migrationsDs),
          `down() of ${name} restores the previous schema`,
        ).toEqual(reference[ROUNDTRIP_COUNT - i]);
      }
    } finally {
      // Always leave the shared e2e database at the latest migration.
      await migrationsDs.runMigrations({ transaction: 'each' });
    }
    expect(await schemaSnapshot(migrationsDs)).toEqual(before);

    // TC17: All 7 human users remain intact while child bot rows were cleaned on down()
    const remainingHumans = await migrationsDs.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM users WHERE is_bot = false`,
    );
    expect(remainingHumans[0]!.count).toBe(7);

    // Verify backfill (B7): existing rows before up had joined_at = created_at
    const members = await migrationsDs.query<
      { member_id: string; joined_at: Date; created_at: Date }[]
    >(
      `SELECT member_id, joined_at, created_at FROM project_members WHERE project_id = $1`,
      [active!.id],
    );
    expect(members).toHaveLength(6);
    for (const m of members) {
      expect(m.joined_at).toEqual(m.created_at);
    }

    // Verify ApplyProjectAccessPolicies updates on realistic rows (AC-13, AC-14, DB B4.4)
    const activeProjectMembers = await migrationsDs.query<
      { member_id: string; role: string; is_active: boolean }[]
    >(
      `SELECT member_id, role, is_active FROM project_members WHERE project_id = $1 ORDER BY member_id`,
      [active!.id],
    );
    const memberMap = new Map(
      activeProjectMembers.map((m) => [m.member_id, m]),
    );
    expect(memberMap.get(ownerId)?.is_active).toBe(false);
    expect(memberMap.get(ownerId)?.role).toBe('admin');
    expect(memberMap.get(formerAdminId)?.is_active).toBe(false);
    expect(memberMap.get(formerAdminId)?.role).toBe('admin');
    expect(memberMap.get(guestId)?.is_active).toBe(true);
    expect(memberMap.get(guestId)?.role).toBe('viewer');
    expect(memberMap.get(memberViewerId)?.is_active).toBe(true);
    expect(memberMap.get(memberViewerId)?.role).toBe('commenter');
    expect(memberMap.get(memberContribId)?.is_active).toBe(true);
    expect(memberMap.get(memberContribId)?.role).toBe('contributor');
    expect(memberMap.get(formerId)?.is_active).toBe(false);
    expect(memberMap.get(formerId)?.role).toBe('contributor');

    const appliedHistory = await migrationsDs.query<
      { member_id: string; from_role: string; to_role: string | null }[]
    >(
      `SELECT member_id, from_role, to_role FROM project_member_role_history
       WHERE change_type = 'workspace_role_applied' AND request_id = 'migration:ApplyProjectAccessPolicies'
       ORDER BY member_id`,
    );
    expect(appliedHistory).toHaveLength(4);
    const historyMap = new Map(appliedHistory.map((h) => [h.member_id, h]));
    expect(historyMap.get(ownerId)).toMatchObject({
      from_role: 'admin',
      to_role: null,
    });
    expect(historyMap.get(formerAdminId)).toMatchObject({
      from_role: 'admin',
      to_role: null,
    });
    expect(historyMap.get(guestId)).toMatchObject({
      from_role: 'contributor',
      to_role: 'viewer',
    });
    expect(historyMap.get(memberViewerId)).toMatchObject({
      from_role: 'viewer',
      to_role: 'commenter',
    });

    // Verify role_permission_history round-trip
    const historyRows = await migrationsDs.query<
      { scope: string; role_key: string }[]
    >(
      `SELECT scope, role_key FROM role_permission_history WHERE scope = 'project' AND permission_key = 'project.workitems.view' AND change_type = 'granted'`,
    );
    expect(historyRows).toHaveLength(1);
    expect(historyRows[0]!.role_key).toBe('viewer');
  });

  it('AC-01: M-03 is 0, project.guest has no rows and project.viewer has permissions', async () => {
    const res = await migrationsDs.query<{ m03: string | number }[]>(`
      SELECT (
        (SELECT count(*) FROM roles WHERE scope = 'project' AND key = 'guest') +
        (SELECT count(*) FROM role_permissions WHERE scope = 'project' AND role_key = 'guest') +
        (SELECT count(*) FROM project_members WHERE role = 'guest') +
        (SELECT count(*) FROM project_member_role_history WHERE 'guest' IN (from_role, to_role)) +
        (SELECT count(*) FROM role_permission_history WHERE scope = 'project' AND role_key = 'guest')
      ) AS m03
    `);
    expect(Number(res[0]?.m03 ?? 0)).toBe(0);

    const viewerPerms = await migrationsDs.query<{ count: string | number }[]>(`
      SELECT count(*) AS count FROM role_permissions WHERE scope = 'project' AND role_key = 'viewer'
    `);
    expect(Number(viewerPerms[0]?.count ?? 0)).toBe(10);
  });

  it('refuses to revert AddProjectMemberJoinedAt if member_added role history rows exist', async () => {
    const ownerId = await createUser(e2e, 'owner-mig-added@openplany.dev', {
      is_superuser: true,
    });
    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'owner-mig-added@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({ name: 'Mig Added', slug: 'mig-added', organizationSize: '2-10' })
      .expect(201);
    const wsId = created.body.id as string;
    const [project] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Mig Added Project', 'MAP', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_member_role_history (workspace_id, project_id, member_id, from_role, to_role, change_type, actor_id)
       VALUES ($1, $2, $3, NULL, 'contributor', 'member_added', $3)`,
      [wsId, project!.id, ownerId],
    );

    // Revert down to RenameProjectGuestToViewer so AddProjectMemberJoinedAt is the last applied migration
    await undoUntil(migrationsDs, 'RenameProjectGuestToViewer');
    const schemaBefore = await schemaSnapshot(migrationsDs);
    try {
      await expect(
        migrationsDs.undoLastMigration({ transaction: 'each' }),
      ).rejects.toThrow(
        /Cannot revert AddProjectMemberJoinedAt: 1 project role history rows use change_type 'member_added'/,
      );
      expect(await schemaSnapshot(migrationsDs)).toEqual(schemaBefore);
    } finally {
      await migrationsDs.runMigrations({ transaction: 'each' });
    }
  });

  it('AC-03: seeds project_access_policies matching DEFAULT_PROJECT_ACCESS_POLICIES', async () => {
    const rows = await migrationsDs.query<
      {
        workspace_role: string;
        implicit_project_role: string | null;
        lowest_assignable_role: string;
        highest_assignable_role: string;
        overrides_project_rank: boolean;
      }[]
    >(
      `SELECT workspace_role, implicit_project_role, lowest_assignable_role, highest_assignable_role, overrides_project_rank
       FROM project_access_policies
       ORDER BY workspace_role`,
    );

    const fromDb = Object.fromEntries(
      rows.map((r) => [
        r.workspace_role,
        {
          workspaceRole: r.workspace_role,
          implicitProjectRole: r.implicit_project_role,
          lowestAssignableRole: r.lowest_assignable_role,
          highestAssignableRole: r.highest_assignable_role,
          overridesProjectRank: r.overrides_project_rank,
        },
      ]),
    );

    expect(fromDb).toEqual(DEFAULT_PROJECT_ACCESS_POLICIES);
  });

  it('AC-18: pap_implicit_range_check rejects implicit role with mismatched range', async () => {
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `UPDATE project_access_policies
           SET lowest_assignable_role = 'viewer'
           WHERE workspace_role = 'admin'`,
        ),
      ).rejects.toThrow(/pap_implicit_range_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }
  });

  it('AC-03: MIGRATION_PROJECT_ROLE_RANK equals PROJECT_ROLE_RANK', () => {
    expect(MIGRATION_PROJECT_ROLE_RANK).toEqual(PROJECT_ROLE_RANK);
  });

  it('AC-13, AC-14: M-01 and M-02 metrics are 0 after ApplyProjectAccessPolicies', async () => {
    const m01Res = await migrationsDs.query<{ count: string | number }[]>(`
      SELECT count(*) AS count
      FROM project_members pm
      JOIN workspace_members wm ON wm.workspace_id = pm.workspace_id AND wm.member_id = pm.member_id AND wm.is_active
      JOIN project_access_policies p ON p.workspace_role = wm.role
      WHERE pm.is_active AND p.implicit_project_role IS NOT NULL
    `);
    expect(Number(m01Res[0]?.count ?? 0)).toBe(0);

    const m02Res = await migrationsDs.query<{ count: string | number }[]>(`
      SELECT count(*) AS count
      FROM project_members pm
      JOIN workspace_members wm ON wm.workspace_id = pm.workspace_id AND wm.member_id = pm.member_id AND wm.is_active
      WHERE pm.is_active AND ((wm.role = 'guest' AND pm.role <> 'viewer') OR (wm.role = 'member' AND pm.role = 'viewer'))
    `);
    expect(Number(m02Res[0]?.count ?? 0)).toBe(0);
  });

  it('refuses to revert ApplyProjectAccessPolicies if later workspace_role_applied role history rows exist', async () => {
    const ownerId = await createUser(e2e, 'owner-mig-later@openplany.dev', {
      is_superuser: true,
    });
    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'owner-mig-later@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({
        name: 'Mig Later',
        slug: 'mig-later',
        organizationSize: '2-10',
      })
      .expect(201);
    const wsId = created.body.id as string;
    const [project] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Mig Later Project', 'MLP', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );
    await e2e.dataSource.query(
      `INSERT INTO project_member_role_history (workspace_id, project_id, member_id, from_role, to_role, change_type, actor_id, request_id)
       VALUES ($1, $2, $3, 'viewer', 'commenter', 'workspace_role_applied', $3, 'req-later-change')`,
      [wsId, project!.id, ownerId],
    );

    // Revert down to AddProjectRoleChangedHistory so ApplyProjectAccessPolicies is the last applied migration
    await undoUntil(migrationsDs, 'AddProjectRoleChangedHistory');
    const schemaBefore = await schemaSnapshot(migrationsDs);
    try {
      await expect(
        migrationsDs.undoLastMigration({ transaction: 'each' }),
      ).rejects.toThrow(
        /Cannot revert ApplyProjectAccessPolicies: 1 later role changes depend on it/,
      );
      expect(await schemaSnapshot(migrationsDs)).toEqual(schemaBefore);
    } finally {
      await e2e.dataSource.query(
        `DELETE FROM project_member_role_history WHERE request_id = 'req-later-change'`,
      );
      await migrationsDs.runMigrations({ transaction: 'each' });
    }
  });

  it('AC-16: refuses to revert CreateProjectAccessPolicies if workspace_role_applied role history rows exist', async () => {
    const ownerId = await createUser(e2e, 'owner-mig-applied@openplany.dev', {
      is_superuser: true,
    });
    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'owner-mig-applied@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({
        name: 'Mig Applied',
        slug: 'mig-applied',
        organizationSize: '2-10',
      })
      .expect(201);
    const wsId = created.body.id as string;
    const [project] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Mig Applied Project', 'MAP2', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );

    // 1. Revert down to ApplyProjectAccessPolicies first (when no later changes exist, they revert cleanly)
    await undoUntil(migrationsDs, 'ApplyProjectAccessPolicies');

    try {
      await e2e.dataSource.query(
        `INSERT INTO project_member_role_history (workspace_id, project_id, member_id, from_role, to_role, change_type, actor_id, request_id)
         VALUES ($1, $2, $3, 'viewer', 'commenter', 'workspace_role_applied', $3, 'req-test-applied')`,
        [wsId, project!.id, ownerId],
      );

      const schemaBefore = await schemaSnapshot(migrationsDs);
      await expect(
        migrationsDs.undoLastMigration({ transaction: 'each' }),
      ).rejects.toThrow(
        /Cannot revert CreateProjectAccessPolicies: 1 project role history rows use change_type 'workspace_role_applied'/,
      );
      expect(await schemaSnapshot(migrationsDs)).toEqual(schemaBefore);
    } finally {
      await e2e.dataSource.query(
        `DELETE FROM project_member_role_history WHERE change_type = 'workspace_role_applied'`,
      );
      await migrationsDs.runMigrations({ transaction: 'each' });
    }
  });

  it('AC-13, AC-14, AC-15: ApplyProjectAccessPolicies updates the 6 input rows and down() restores them', async () => {
    // 1. Setup workspace and project while at latest schema so HTTP auth matches current User entity
    const adminUser = await createUser(e2e, 'ac13-admin@openplany.dev', {
      is_superuser: true,
    });
    const guestUser = await createUser(e2e, 'ac13-guest@openplany.dev');
    const memberViewUser = await createUser(e2e, 'ac13-memview@openplany.dev');
    const memberContribUser = await createUser(
      e2e,
      'ac13-memcontrib@openplany.dev',
    );
    const formerAdminUser = await createUser(
      e2e,
      'ac13-formeradmin@openplany.dev',
    );
    const formerMemberUser = await createUser(
      e2e,
      'ac13-formermem@openplany.dev',
    );

    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'ac13-admin@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({ name: 'AC13 WS', slug: 'ac13-ws', organizationSize: '2-10' })
      .expect(201);
    const wsId = created.body.id as string;

    await e2e.dataSource.query(
      `INSERT INTO workspace_members (workspace_id, member_id, role, is_active)
       VALUES ($1, $2, 'guest', true),
              ($1, $3, 'member', true),
              ($1, $4, 'member', true),
              ($1, $5, 'admin', false),
              ($1, $6, 'member', false)`,
      [
        wsId,
        guestUser,
        memberViewUser,
        memberContribUser,
        formerAdminUser,
        formerMemberUser,
      ],
    );

    const [project] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'AC13 Project', 'AC13P', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );
    const pId = project!.id;

    // 2. Revert down to ApplyProjectAccessPolicies before inserting the 6 pre-policy project_members rows
    await undoUntil(migrationsDs, 'ApplyProjectAccessPolicies');

    // (1) active Workspace Admin with 'admin'
    // (2) active Guest with 'contributor'
    // (3) active Member with 'viewer'
    // (4) active Member with 'contributor'
    // (5) active project member row with 'admin' whose workspace role was 'admin' but is now inactive
    // (6) active project member row with 'contributor' whose workspace role was 'member' but is now inactive
    await e2e.dataSource.query(
      `INSERT INTO project_members (project_id, workspace_id, member_id, role, is_active)
       VALUES ($1, $2, $3, 'admin', true),
              ($1, $2, $4, 'contributor', true),
              ($1, $2, $5, 'viewer', true),
              ($1, $2, $6, 'contributor', true),
              ($1, $2, $7, 'admin', true),
              ($1, $2, $8, 'contributor', true)`,
      [
        pId,
        wsId,
        adminUser,
        guestUser,
        memberViewUser,
        memberContribUser,
        formerAdminUser,
        formerMemberUser,
      ],
    );

    const schemaBeforeUp = await schemaSnapshot(migrationsDs);

    try {
      // 3. Run up() for ApplyProjectAccessPolicies
      await migrationsDs.runMigrations({ transaction: 'each' });

      // Check AC-13:
      // (1) and (5) is_active = false
      // (2) -> viewer
      // (3) -> commenter
      // (4) and (6) unchanged
      const rowsAfterUp = await migrationsDs.query<
        { member_id: string; role: string; is_active: boolean }[]
      >(
        `SELECT member_id, role, is_active FROM project_members WHERE project_id = $1`,
        [pId],
      );
      const afterMap = new Map(rowsAfterUp.map((r) => [r.member_id, r]));

      expect(afterMap.get(adminUser)).toMatchObject({
        is_active: false,
        role: 'admin',
      });
      expect(afterMap.get(formerAdminUser)).toMatchObject({
        is_active: false,
        role: 'admin',
      });
      expect(afterMap.get(guestUser)).toMatchObject({
        is_active: true,
        role: 'viewer',
      });
      expect(afterMap.get(memberViewUser)).toMatchObject({
        is_active: true,
        role: 'commenter',
      });
      expect(afterMap.get(memberContribUser)).toMatchObject({
        is_active: true,
        role: 'contributor',
      });
      expect(afterMap.get(formerMemberUser)).toMatchObject({
        is_active: true,
        role: 'contributor',
      });

      // Check AC-14: exactly 4 history rows with workspace_role_applied
      const historyRows = await migrationsDs.query<
        {
          member_id: string;
          from_role: string;
          to_role: string | null;
          actor_id: string | null;
          request_id: string;
        }[]
      >(
        `SELECT member_id, from_role, to_role, actor_id, request_id FROM project_member_role_history
         WHERE project_id = $1 AND change_type = 'workspace_role_applied'`,
        [pId],
      );
      expect(historyRows).toHaveLength(4);
      const hMap = new Map(historyRows.map((h) => [h.member_id, h]));
      expect(hMap.get(adminUser)).toMatchObject({
        from_role: 'admin',
        to_role: null,
        actor_id: null,
        request_id: 'migration:ApplyProjectAccessPolicies',
      });
      expect(hMap.get(formerAdminUser)).toMatchObject({
        from_role: 'admin',
        to_role: null,
        actor_id: null,
        request_id: 'migration:ApplyProjectAccessPolicies',
      });
      expect(hMap.get(guestUser)).toMatchObject({
        from_role: 'contributor',
        to_role: 'viewer',
        actor_id: null,
        request_id: 'migration:ApplyProjectAccessPolicies',
      });
      expect(hMap.get(memberViewUser)).toMatchObject({
        from_role: 'viewer',
        to_role: 'commenter',
        actor_id: null,
        request_id: 'migration:ApplyProjectAccessPolicies',
      });

      // 4. Test AC-15: down() reverts all changes and deletes history rows
      await undoUntil(migrationsDs, 'ApplyProjectAccessPolicies');

      const rowsAfterDown = await migrationsDs.query<
        { member_id: string; role: string; is_active: boolean }[]
      >(
        `SELECT member_id, role, is_active FROM project_members WHERE project_id = $1`,
        [pId],
      );
      const downMap = new Map(rowsAfterDown.map((r) => [r.member_id, r]));
      expect(downMap.get(adminUser)).toMatchObject({
        is_active: true,
        role: 'admin',
      });
      expect(downMap.get(formerAdminUser)).toMatchObject({
        is_active: true,
        role: 'admin',
      });
      expect(downMap.get(guestUser)).toMatchObject({
        is_active: true,
        role: 'contributor',
      });
      expect(downMap.get(memberViewUser)).toMatchObject({
        is_active: true,
        role: 'viewer',
      });
      expect(downMap.get(memberContribUser)).toMatchObject({
        is_active: true,
        role: 'contributor',
      });
      expect(downMap.get(formerMemberUser)).toMatchObject({
        is_active: true,
        role: 'contributor',
      });

      const historyAfterDown = await migrationsDs.query(
        `SELECT 1 FROM project_member_role_history WHERE project_id = $1 AND change_type = 'workspace_role_applied'`,
        [pId],
      );
      expect(historyAfterDown).toHaveLength(0);

      const schemaAfterDown = await schemaSnapshot(migrationsDs);
      expect(schemaAfterDown).toEqual(schemaBeforeUp);
    } finally {
      await migrationsDs.runMigrations({ transaction: 'each' });
    }
  });

  it('AddProjectRoleChangedHistory down() refuses when role_changed rows exist and succeeds when clean', async () => {
    const ownerId = await createUser(e2e, 'owner-cpr-mig@openplany.dev', {
      is_superuser: true,
    });
    const memberUser = await createUser(e2e, 'target-cpr-mig@openplany.dev');
    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'owner-cpr-mig@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({
        name: 'WS Mig CPR',
        slug: 'ws-mig-cpr',
        organizationSize: '2-10',
      })
      .expect(201);
    const wsId = created.body.id as string;
    const [project] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, identifier, name, icon_name, icon_color, cover_key, created_by_id)
       VALUES ($1, 'PRJMC', 'Project Mig CPR', 'square-check', '#868E96', 'cover-01', $2) RETURNING id`,
      [wsId, ownerId],
    );
    const pId = project!.id;

    await migrationsDs.query(
      `INSERT INTO project_member_role_history (
        workspace_id, project_id, member_id, role_scope, from_role, to_role, change_type, actor_id, request_id
      ) VALUES ($1, $2, $3, 'project', 'commenter', 'contributor', 'role_changed', $4, 'req-mig-test')`,
      [wsId, pId, memberUser, ownerId],
    );

    // Revert down to EnableUnaccent so AddProjectRoleChangedHistory is the last applied migration
    await undoUntil(migrationsDs, 'EnableUnaccent');

    try {
      await expect(
        migrationsDs.undoLastMigration({ transaction: 'each' }),
      ).rejects.toThrow(
        /Cannot revert AddProjectRoleChangedHistory: 1 project role history rows use change_type 'role_changed'/,
      );

      await migrationsDs.query(
        `DELETE FROM project_member_role_history WHERE change_type = 'role_changed' AND member_id = $1`,
        [memberUser],
      );

      await migrationsDs.undoLastMigration({ transaction: 'each' });

      await migrationsDs.runMigrations({ transaction: 'each' });
    } finally {
      await migrationsDs.query(
        `DELETE FROM project_member_role_history WHERE change_type = 'role_changed' AND member_id = $1`,
        [memberUser],
      );
      await migrationsDs.runMigrations({ transaction: 'each' });
    }
  });

  it('EnableUnaccent: rejects when extension is unavailable and supports up/down round-trip (DB B2)', async () => {
    // Unit pre-check test: throws specific error if unaccent is not available in pg_available_extensions
    const fakeQueryRunner = {
      query: vi.fn().mockResolvedValue([]),
    };
    const migration = new EnableUnaccent1791610400000();
    await expect(
      migration.up(fakeQueryRunner as unknown as import('typeorm').QueryRunner),
    ).rejects.toThrow(
      'PostgreSQL extension `unaccent` is not available. Install the postgresql-contrib package (or enable `unaccent` on your managed database) and run the migrations again.',
    );

    // Live round-trip on database
    // Revert down to EnableUnaccent
    await undoUntil(migrationsDs, 'EnableUnaccent');
    const droppedExt = await migrationsDs.query(
      `SELECT 1 FROM pg_extension WHERE extname = 'unaccent'`,
    );
    expect(droppedExt).toHaveLength(0);

    await migrationsDs.runMigrations({ transaction: 'each' });
    const createdExt = await migrationsDs.query(
      `SELECT 1 FROM pg_extension WHERE extname = 'unaccent'`,
    );
    expect(createdExt).toHaveLength(1);
  });

  it('CreateWorkItems: rejects when table already exists and supports up/down round-trip (DB B2)', async () => {
    // Unit pre-check test: throws specific error if work_items already exists
    const fakeQueryRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('SELECT 1 FROM information_schema.tables')) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    const migration = new CreateWorkItems1791610500000();
    await expect(
      migration.up(fakeQueryRunner as unknown as import('typeorm').QueryRunner),
    ).rejects.toThrow('Cannot create work_items: table already exists.');

    // Live round-trip on database
    await undoUntil(migrationsDs, 'CreateWorkItems');
    const droppedTable = await migrationsDs.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'work_items'`,
    );
    expect(droppedTable).toHaveLength(0);

    await migrationsDs.runMigrations({ transaction: 'each' });
    const createdTable = await migrationsDs.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'work_items'`,
    );
    expect(createdTable).toHaveLength(1);
  });

  it('CreateWorkItemStates: rejects when table/column/permission already exists and supports up/down round-trip with backfill (DB B2, AC-38)', async () => {
    // 1. Unit pre-check tests
    const tableExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("table_name = 'work_item_states'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    const migration = new CreateWorkItemStates1791610600000();
    await expect(
      migration.up(
        tableExistsRunner as unknown as import('typeorm').QueryRunner,
      ),
    ).rejects.toThrow('Cannot create work_item_states: table already exists.');

    const colExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("column_name = 'state_id'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(colExistsRunner as unknown as import('typeorm').QueryRunner),
    ).rejects.toThrow(
      'Cannot create work_items.state_id: column already exists.',
    );

    const permExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("key = 'workspace.states.manage'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(
        permExistsRunner as unknown as import('typeorm').QueryRunner,
      ),
    ).rejects.toThrow(
      'Cannot add permission workspace.states.manage: permission already exists.',
    );

    // 2. Live round-trip on database
    // Seed user, workspace, and project while at latest schema so HTTP auth matches current User entity
    const ownerId = await createUser(e2e, 'mig-backfill@openplany.dev', {
      is_superuser: true,
    });
    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'mig-backfill@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({ name: 'Mig Backfill', slug: 'mig-bf', organizationSize: '2-10' })
      .expect(201);
    const wsId = created.body.id as string;
    const [project] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Mig BF Project', 'MBF', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );

    // Revert CreateWorkItemStates
    await undoUntil(migrationsDs, 'CreateWorkItemStates');

    // Verify work_item_states table is dropped
    const droppedTable = await migrationsDs.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'work_item_states'`,
    );
    expect(droppedTable).toHaveLength(0);

    // Verify state_id column is dropped from work_items
    const droppedCol = await migrationsDs.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'work_items' AND column_name = 'state_id'`,
    );
    expect(droppedCol).toHaveLength(0);

    // Verify permissions dropped
    const droppedPerm = await migrationsDs.query(
      `SELECT 1 FROM permissions WHERE key = 'workspace.states.manage'`,
    );
    expect(droppedPerm).toHaveLength(0);

    // Insert a work item without state_id (feature 20 state)
    const [insertedWi] = await insertWorkItem(e2e.dataSource, {
      workspaceId: wsId,
      projectId: project!.id,
      number: 1,
      title: 'Pre-migration item',
      description: 'Backfill test',
      createdById: ownerId,
    });

    // Re-apply CreateWorkItemStates
    await migrationsDs.runMigrations({ transaction: 'each' });

    // Verify 5 default rows exist
    const defaultStates = await migrationsDs.query<
      { default_key: string; name: string }[]
    >(
      `SELECT default_key, name FROM work_item_states WHERE level = 'default' ORDER BY default_key`,
    );
    expect(defaultStates).toHaveLength(5);
    const backlogId = (
      await migrationsDs.query<{ id: string }[]>(
        `SELECT id FROM work_item_states WHERE default_key = 'backlog'`,
      )
    )[0]!.id;

    // Verify work item was backfilled with Backlog's state ID (AC-38)
    const backfilledWi = await migrationsDs.query<{ state_id: string }[]>(
      `SELECT state_id FROM work_items WHERE id = $1`,
      [insertedWi!.id],
    );
    expect(backfilledWi[0]!.state_id).toBe(backlogId);

    // Verify permission was seeded
    const perm = await migrationsDs.query<{ key: string }[]>(
      `SELECT key FROM permissions WHERE key = 'workspace.states.manage'`,
    );
    expect(perm).toHaveLength(1);
  });

  it('CreateWorkItemPriorities1791610700000: pre-checks, down() with real rows at three levels, backfill None (AC-12, INV-03)', async () => {
    // 1. Pre-checks unit verification
    const migration = new CreateWorkItemPriorities1791610700000();

    const tableExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("table_name = 'work_item_priorities'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(
        tableExistsRunner as unknown as import('typeorm').QueryRunner,
      ),
    ).rejects.toThrow(
      'Cannot create work_item_priorities: table already exists.',
    );

    const colExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("column_name = 'priority_id'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(colExistsRunner as unknown as import('typeorm').QueryRunner),
    ).rejects.toThrow(
      'Cannot create work_items.priority_id: column already exists.',
    );

    const funcExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("proname = 'work_item_priorities_protect_defaults'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(
        funcExistsRunner as unknown as import('typeorm').QueryRunner,
      ),
    ).rejects.toThrow(
      'Cannot create work_item_priorities: trigger function already exists.',
    );

    // 2. Ensure database is fully migrated before inserting real rows
    await migrationsDs.runMigrations({ transaction: 'each' });

    // Seed workspace, project, user
    const ownerId = await createUser(e2e, 'mig-priority@openplany.dev', {
      is_superuser: true,
    });
    const created = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'mig-priority@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({
        name: 'Mig Priority WS',
        slug: 'mig-prio',
        organizationSize: '2-10',
      })
      .expect(201);
    const wsId = created.body.id as string;
    const [project] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Mig Prio Project', 'MPP', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );

    // Insert real rows across all three levels:
    // (a) workspace priority
    const [_wsPriority] = await migrationsDs.query<{ id: string }[]>(
      `INSERT INTO work_item_priorities (level, workspace_id, name, priority_band, color, created_at, updated_at)
       VALUES ('workspace', $1, 'Blocker', 'urgent', '#B05A5A', now(), now()) RETURNING id`,
      [wsId],
    );

    // (b) project priority
    const [projPriority] = await migrationsDs.query<{ id: string }[]>(
      `INSERT INTO work_item_priorities (level, workspace_id, project_id, name, priority_band, color, created_at, updated_at)
       VALUES ('project', $1, $2, 'Nice to have', 'low', '#3E7BD6', now(), now()) RETURNING id`,
      [wsId, project!.id],
    );

    // (c) soft-deleted priority
    await migrationsDs.query(
      `INSERT INTO work_item_priorities (level, workspace_id, name, priority_band, color, created_at, updated_at, deleted_at)
       VALUES ('workspace', $1, 'Deleted Priority', 'medium', '#E08A1E', now(), now(), now())`,
      [wsId],
    );

    // (d) work item pointing to project priority (live)
    await insertWorkItem(e2e.dataSource, {
      workspaceId: wsId,
      projectId: project!.id,
      number: 1,
      title: 'Item with project priority',
      priorityId: projPriority!.id,
      createdById: ownerId,
    });

    // (e) work item pointing to project priority (soft-deleted)
    await insertWorkItem(e2e.dataSource, {
      workspaceId: wsId,
      projectId: project!.id,
      number: 2,
      title: 'Deleted item with project priority',
      priorityId: projPriority!.id,
      createdById: ownerId,
      deletedAt: new Date(),
    });

    // 3. Revert CreateWorkItemPriorities
    await undoUntil(migrationsDs, 'CreateWorkItemPriorities');

    // Verify work_item_priorities table is dropped
    const droppedTable = await migrationsDs.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'work_item_priorities'`,
    );
    expect(droppedTable).toHaveLength(0);

    // Verify priority_id column is dropped from work_items
    const droppedCol = await migrationsDs.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'work_items' AND column_name = 'priority_id'`,
    );
    expect(droppedCol).toHaveLength(0);

    // 4. Insert work items without priority_id (pre-migration state: 1 live, 1 soft-deleted)
    const [liveWi] = await insertWorkItem(e2e.dataSource, {
      workspaceId: wsId,
      projectId: project!.id,
      number: 3,
      title: 'Pre-priority live item',
      createdById: ownerId,
    });
    const [deletedWi] = await insertWorkItem(e2e.dataSource, {
      workspaceId: wsId,
      projectId: project!.id,
      number: 4,
      title: 'Pre-priority deleted item',
      createdById: ownerId,
      deletedAt: new Date(),
    });

    // 5. Re-apply CreateWorkItemPriorities
    await migrationsDs.runMigrations({ transaction: 'each' });

    // Verify 5 default rows match DEFAULT_PRIORITIES
    const defaultPriorities = await migrationsDs.query<
      {
        default_key: string;
        priority_band: string;
        color: string;
        name: string;
      }[]
    >(
      `SELECT default_key, priority_band, color, name FROM work_item_priorities WHERE level = 'default' ORDER BY default_key`,
    );
    expect(defaultPriorities).toHaveLength(5);
    for (const def of DEFAULT_PRIORITIES) {
      const match = defaultPriorities.find((p) => p.default_key === def.key);
      expect(match).toBeDefined();
      expect(match!.priority_band).toBe(def.band);
      expect(match!.color).toBe(def.color);
    }

    const noneId = (
      await migrationsDs.query<{ id: string }[]>(
        `SELECT id FROM work_item_priorities WHERE default_key = 'none'`,
      )
    )[0]!.id;

    // Verify both live and deleted work items backfilled to None (AC-12, INV-03)
    const backfilledLive = await migrationsDs.query<{ priority_id: string }[]>(
      `SELECT priority_id FROM work_items WHERE id = $1`,
      [liveWi!.id],
    );
    expect(backfilledLive[0]!.priority_id).toBe(noneId);

    const backfilledDeleted = await migrationsDs.query<
      { priority_id: string }[]
    >(`SELECT priority_id FROM work_items WHERE id = $1`, [deletedWi!.id]);
    expect(backfilledDeleted[0]!.priority_id).toBe(noneId);
  });

  it('AddHumanSponsoredAiAgents1791610800000: pre-checks, constraints, full FK indexes, and reversible round-trip (TC17)', async () => {
    const migration = new AddHumanSponsoredAiAgents1791610800000();

    const tableExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("table_name = 'agent_project_scopes'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(
        tableExistsRunner as unknown as import('typeorm').QueryRunner,
      ),
    ).rejects.toThrow(
      'Cannot create agent_project_scopes: table already exists.',
    );

    const colExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("column_name = 'owner_user_id'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(colExistsRunner as unknown as import('typeorm').QueryRunner),
    ).rejects.toThrow(
      'Cannot create users.owner_user_id: column already exists.',
    );

    const dupUsernameRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (
          sql.includes(
            'SELECT count(*)::int AS count FROM users WHERE is_bot = true',
          )
        ) {
          return [{ count: 0 }];
        }
        if (sql.includes('GROUP BY lower(username)')) {
          return [{ uname: 'binh.coder-1' }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(
        dupUsernameRunner as unknown as import('typeorm').QueryRunner,
      ),
    ).rejects.toThrow(
      'Cannot create users_username_lower_key: duplicate case-insensitive usernames exist.',
    );

    await migrationsDs.runMigrations({ transaction: 'each' });

    // Verify all FK columns on users and agent_project_scopes carry full (non-partial) indexes (PS4, L16)
    const fkIndexes = await migrationsDs.query<
      { indexname: string; indexdef: string }[]
    >(`
      SELECT indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'users_owner_user_id_idx',
          'users_username_lower_key',
          'idx_aps_workspace_id',
          'idx_aps_project_id',
          'idx_aps_agent_user_id',
          'idx_aps_owner_user_id',
          'idx_aps_blocked_by_id'
        )
      ORDER BY indexname
    `);
    expect(fkIndexes).toHaveLength(7);
    for (const idx of fkIndexes) {
      expect(idx.indexdef.includes(' WHERE ')).toBe(false);
    }

    const ownerId = await createUser(e2e, 'mig-agent-owner@openplany.dev', {
      is_superuser: true,
    });

    // Verify users_bot_owner_check enforces human vs bot owner_user_id invariant
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
           VALUES ('!bot-unusable', 'orphan.bot-1', NULL, 'Orphan Bot', true, true, true, NULL)`,
        ),
      ).rejects.toThrow(/users_bot_owner_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `UPDATE users SET owner_user_id = $1 WHERE id = $1`,
          [ownerId],
        ),
      ).rejects.toThrow(/users_bot_owner_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    // Verify case-insensitive username uniqueness on users_username_lower_key
    const [botRow] = await migrationsDs.query<{ id: string }[]>(
      `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
       VALUES ('!bot-unusable', 'binh.coder-1', NULL, 'Binh Coder 1', true, true, true, $1)
       RETURNING id`,
      [ownerId],
    );
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
           VALUES ('!bot-unusable', 'Binh.Coder-1', NULL, 'Duplicate', true, true, true, $1)`,
          [ownerId],
        ),
      ).rejects.toThrow(/users_username_lower_key/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    // Seed workspace, project, work_item, and agent_project_scopes, then revert and re-apply AddHumanSponsoredAiAgents
    const wsCreated = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'mig-agent-owner@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({
        name: 'Mig Agent WS',
        slug: 'mig-agent-ws',
        organizationSize: '2-10',
      })
      .expect(201);
    const wsId = wsCreated.body.id as string;
    const [proj] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Agent Proj', 'AGP', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );
    await insertWorkItem(e2e.dataSource, {
      workspaceId: wsId,
      projectId: proj!.id,
      number: 1,
      title: 'Human work item survives agent migration revert',
      createdById: ownerId,
    });
    await migrationsDs.query(
      `INSERT INTO agent_project_scopes (workspace_id, project_id, agent_user_id, owner_user_id, scoped_role, is_enabled)
       VALUES ($1, $2, $3, $4, 'contributor', true)`,
      [wsId, proj!.id, botRow!.id, ownerId],
    );

    await undoUntil(migrationsDs, 'AddHumanSponsoredAiAgents');

    const droppedScopes = await migrationsDs.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'agent_project_scopes'`,
    );
    expect(droppedScopes).toHaveLength(0);
    const droppedOwnerCol = await migrationsDs.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'owner_user_id'`,
    );
    expect(droppedOwnerCol).toHaveLength(0);

    await migrationsDs.runMigrations({ transaction: 'each' });

    const humanStillExists = await migrationsDs.query<{ id: string }[]>(
      `SELECT id FROM users WHERE id = $1 AND is_bot = false`,
      [ownerId],
    );
    expect(humanStillExists).toHaveLength(1);
    const workItemStillExists = await migrationsDs.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM work_items WHERE project_id = $1`,
      [proj!.id],
    );
    expect(workItemStillExists[0]!.count).toBe(1);
  });

  it('AddAdminAgentHold1791610900000: admin hold columns, full FK index, users_admin_hold_check, and reversible round-trip (TC05, change 0005)', async () => {
    const migration = new AddAdminAgentHold1791610900000();

    // Pre-check refuses a re-run over an existing column
    const colExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("column_name = 'admin_deactivated_at'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(colExistsRunner as unknown as import('typeorm').QueryRunner),
    ).rejects.toThrow(
      'Cannot create users.admin_deactivated_at: column already exists.',
    );

    await migrationsDs.runMigrations({ transaction: 'each' });

    // Full (non-partial) FK index on users.admin_deactivated_by_id (PS4, L16)
    const fkIndexes = await migrationsDs.query<
      { indexname: string; indexdef: string }[]
    >(`
      SELECT indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = 'users_admin_deactivated_by_id_idx'
    `);
    expect(fkIndexes).toHaveLength(1);
    expect(fkIndexes[0]!.indexdef.includes(' WHERE ')).toBe(false);

    // A held agent over realistic rows
    const ownerId = await createUser(e2e, 'mig-hold-owner@openplany.dev', {
      is_superuser: true,
    });
    const adminId = await createUser(e2e, 'mig-hold-admin@openplany.dev', {
      is_superuser: true,
    });
    const [heldAgent] = await migrationsDs.query<{ id: string }[]>(
      `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id, admin_deactivated_at, admin_deactivated_by_id)
       VALUES ('!bot-unusable', 'mig.hold-bot-1', NULL, 'Mig Hold Bot 1', false, true, true, $1, now(), $2)
       RETURNING id`,
      [ownerId, adminId],
    );

    // TC05: a raw reactivation of a held agent violates users_admin_hold_check
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(`UPDATE users SET is_active = true WHERE id = $1`, [
          heldAgent!.id,
        ]),
      ).rejects.toThrow(/users_admin_hold_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    // A human row can never carry a hold
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `UPDATE users SET admin_deactivated_at = now() WHERE id = $1`,
          [ownerId],
        ),
      ).rejects.toThrow(/users_admin_hold_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    // down() drops the check, the index and both columns; up() restores them
    await undoUntil(migrationsDs, 'AddAdminAgentHold');

    const droppedCols = await migrationsDs.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name IN ('admin_deactivated_at', 'admin_deactivated_by_id')`,
    );
    expect(droppedCols).toHaveLength(0);
    const droppedCheck = await migrationsDs.query(
      `SELECT 1 FROM pg_constraint WHERE conname = 'users_admin_hold_check'`,
    );
    expect(droppedCheck).toHaveLength(0);
    const droppedIndex = await migrationsDs.query(
      `SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'users_admin_deactivated_by_id_idx'`,
    );
    expect(droppedIndex).toHaveLength(0);

    // The held agent row itself survives the revert (no user rows are deleted)
    const agentSurvives = await migrationsDs.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM users WHERE id = $1`,
      [heldAgent!.id],
    );
    expect(agentSurvives[0]!.count).toBe(1);

    await migrationsDs.runMigrations({ transaction: 'each' });

    const restoredCols = await migrationsDs.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name IN ('admin_deactivated_at', 'admin_deactivated_by_id')`,
    );
    expect(restoredCols).toHaveLength(2);
    // No backfill: the re-applied stamp columns are empty
    const stampAfterReapply = await migrationsDs.query<
      { admin_deactivated_at: Date | null }[]
    >(`SELECT admin_deactivated_at FROM users WHERE id = $1`, [heldAgent!.id]);
    expect(stampAfterReapply[0]!.admin_deactivated_at).toBeNull();
  });

  it('CreatePersonalAccessTokens1791611000000: pre-checks, constraints, full FK indexes, and reversible round-trip over seeded rows (TC11)', async () => {
    const migration = new CreatePersonalAccessTokens1791611000000();

    // Pre-check refuses a re-run over an existing table
    const tableExistsRunner = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("table_name = 'personal_access_tokens'")) {
          return [{ '?column?': 1 }];
        }
        return [];
      }),
    };
    await expect(
      migration.up(
        tableExistsRunner as unknown as import('typeorm').QueryRunner,
      ),
    ).rejects.toThrow(
      'Cannot create personal_access_tokens: table already exists.',
    );

    await migrationsDs.runMigrations({ transaction: 'each' });

    // Full (non-partial) FK indexes (PS4) plus the token_prefix B-tree index
    const patIndexes = await migrationsDs.query<
      { indexname: string; indexdef: string }[]
    >(`
      SELECT indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'idx_pat_agent_user_id',
          'idx_pat_owner_user_id',
          'idx_pat_revoked_by_id',
          'idx_pat_token_prefix'
        )
      ORDER BY indexname
    `);
    expect(patIndexes).toHaveLength(4);
    for (const idx of patIndexes) {
      expect(idx.indexdef.includes(' WHERE ')).toBe(false);
    }

    // Seed a human owner, a child AI agent, an agent_project_scopes row, and
    // active/revoked/expired PAT rows
    const ownerId = await createUser(e2e, 'mig-pat-owner@openplany.dev', {
      is_superuser: true,
    });
    const [agent] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
       VALUES ('!bot-unusable', 'mig.pat-bot-1', NULL, 'Mig Pat Bot 1', true, true, true, $1)
       RETURNING id`,
      [ownerId],
    );
    const wsCreated = await request(e2e.app.getHttpServer())
      .post('/api/workspaces')
      .set('Cookie', await signInCookie(e2e, 'mig-pat-owner@openplany.dev'))
      .set('Origin', DEFAULT_E2E_ORIGIN)
      .send({
        name: 'Mig Pat WS',
        slug: 'mig-pat-ws',
        organizationSize: '2-10',
      })
      .expect(201);
    const wsId = wsCreated.body.id as string;
    const [proj] = await e2e.dataSource.query<{ id: string }[]>(
      `INSERT INTO projects (workspace_id, name, identifier, icon_name, icon_color, cover_key, timezone)
       VALUES ($1, 'Mig Pat Project', 'MPP', 'square-check', '#868E96', 'cover-01', 'UTC') RETURNING id`,
      [wsId],
    );
    await migrationsDs.query(
      `INSERT INTO agent_project_scopes (workspace_id, project_id, agent_user_id, owner_user_id, scoped_role, is_enabled)
       VALUES ($1, $2, $3, $4, 'contributor', true)`,
      [wsId, proj!.id, agent!.id, ownerId],
    );
    await migrationsDs.query(
      `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at)
       VALUES ($1, $2, 'Active key', 'op_pat_active01', repeat('a1', 32), now() + interval '30 days')`,
      [agent!.id, ownerId],
    );
    await migrationsDs.query(
      `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, revoked_at, revoked_by_id, revoke_reason)
       VALUES ($1, $2, 'Revoked key', 'op_pat_revoked1', repeat('b2', 32), now() + interval '30 days', now(), $2, 'owner_revoked')`,
      [agent!.id, ownerId],
    );
    await migrationsDs.query(
      `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at)
       VALUES ($1, $2, 'Expired key', 'op_pat_expired1', repeat('c3', 32), now() - interval '10 days', now() - interval '40 days')`,
      [agent!.id, ownerId],
    );

    // personal_access_tokens_hash_key rejects a duplicate token_hash
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at)
           VALUES ($1, $2, 'Dup key', 'op_pat_dup01111', repeat('a1', 32), now() + interval '30 days')`,
          [agent!.id, ownerId],
        ),
      ).rejects.toThrow(/personal_access_tokens_hash_key/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    // personal_access_tokens_expiry_check rejects past and >366-day expiries
    // (each in its own transaction: a violated check aborts it).
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at)
           VALUES ($1, $2, 'Past key', 'op_pat_past0111', repeat('d4', 32), now() - interval '1 day', now())`,
          [agent!.id, ownerId],
        ),
      ).rejects.toThrow(/personal_access_tokens_expiry_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `INSERT INTO personal_access_tokens (agent_user_id, owner_user_id, name, token_prefix, token_hash, expires_at, created_at)
           VALUES ($1, $2, 'Far key', 'op_pat_far01111', repeat('e5', 32), now() + interval '367 days', now())`,
          [agent!.id, ownerId],
        ),
      ).rejects.toThrow(/personal_access_tokens_expiry_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    // personal_access_tokens_reason_check rejects unknown reasons
    await migrationsDs.query('BEGIN');
    try {
      await expect(
        migrationsDs.query(
          `UPDATE personal_access_tokens SET revoke_reason = 'rogue_reason' WHERE token_prefix = 'op_pat_active01'`,
        ),
      ).rejects.toThrow(/personal_access_tokens_reason_check/);
    } finally {
      await migrationsDs.query('ROLLBACK');
    }

    // down() drops only personal_access_tokens: users and
    // agent_project_scopes rows survive (TC11)
    await undoUntil(migrationsDs, 'CreatePersonalAccessTokens');
    const droppedTable = await migrationsDs.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'personal_access_tokens'`,
    );
    expect(droppedTable).toHaveLength(0);
    const survivingUsers = await migrationsDs.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM users WHERE id = $1`,
      [ownerId],
    );
    expect(survivingUsers[0]!.count).toBe(1);
    const survivingScopes = await migrationsDs.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM agent_project_scopes`,
    );
    expect(survivingScopes[0]!.count).toBe(1);

    // Re-applying up() succeeds cleanly and starts empty (TC11)
    await migrationsDs.runMigrations({ transaction: 'each' });
    const recreatedTable = await migrationsDs.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'personal_access_tokens'`,
    );
    expect(recreatedTable).toHaveLength(1);
    const patRowsAfterReapply = await migrationsDs.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM personal_access_tokens`,
    );
    expect(patRowsAfterReapply[0]!.count).toBe(0);
  });
});
