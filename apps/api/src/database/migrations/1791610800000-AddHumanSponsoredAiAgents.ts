// Human-sponsored AI agents foundation (Change 0001: users.owner_user_id + agent_project_scopes).
// Hand-written migration: do not regenerate with migration:generate.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddHumanSponsoredAiAgents1791610800000
  implements MigrationInterface
{
  name = 'AddHumanSponsoredAiAgents1791610800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    // 1. Pre-checks (PS4, L16)
    const existingTable = await queryRunner.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'agent_project_scopes'`,
    );
    if (existingTable.length > 0) {
      throw new Error(
        'Cannot create agent_project_scopes: table already exists.',
      );
    }

    const existingCol = await queryRunner.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'owner_user_id'`,
    );
    if (existingCol.length > 0) {
      throw new Error(
        'Cannot create users.owner_user_id: column already exists.',
      );
    }

    // Clean any unreferenced pre-production orphaned bot rows before adding users_bot_owner_check.
    await queryRunner.query(`
      DELETE FROM users u
      WHERE u.is_bot = true
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)
        AND NOT EXISTS (
          SELECT 1 FROM work_items w
          WHERE w.created_by_id = u.id
             OR w.updated_by_id = u.id
        )
    `);

    const remainingOrphanBots = (await queryRunner.query(
      `SELECT count(*)::int AS count FROM users WHERE is_bot = true`,
    )) as { count: number }[];
    if ((remainingOrphanBots[0]?.count ?? 0) > 0) {
      throw new Error(
        'Cannot add users_bot_owner_check: referenced unowned bot rows exist in users.',
      );
    }

    const duplicateUsernames = await queryRunner.query(`
      SELECT lower(username) AS uname
      FROM users
      GROUP BY lower(username)
      HAVING count(*) > 1
      LIMIT 1
    `);
    if (duplicateUsernames.length > 0) {
      throw new Error(
        'Cannot create users_username_lower_key: duplicate case-insensitive usernames exist.',
      );
    }

    // 2. Alter users: owner_user_id + FK + bot-owner integrity check + indexes
    await queryRunner.query(`
      ALTER TABLE users
        ADD COLUMN owner_user_id uuid,
        ADD CONSTRAINT users_owner_user_id_fkey
          FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        ADD CONSTRAINT users_bot_owner_check
          CHECK (
            (is_bot = false AND owner_user_id IS NULL)
            OR
            (is_bot = true AND owner_user_id IS NOT NULL)
          )
    `);

    await queryRunner.query(`
      CREATE INDEX users_owner_user_id_idx ON users (owner_user_id)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX users_username_lower_key ON users (lower(username))
    `);

    // 3. Create agent_project_scopes with full FK indexes
    await queryRunner.query(`
      CREATE TABLE agent_project_scopes (
        id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id  uuid          NOT NULL,
        project_id    uuid          NOT NULL,
        agent_user_id uuid          NOT NULL,
        owner_user_id uuid          NOT NULL,
        scoped_role   varchar(20)   NOT NULL,
        is_enabled    boolean       NOT NULL DEFAULT true,
        blocked_at    timestamptz,
        blocked_by_id uuid,
        created_at    timestamptz   NOT NULL DEFAULT now(),
        updated_at    timestamptz   NOT NULL DEFAULT now(),

        CONSTRAINT agent_project_scopes_project_agent_key
          UNIQUE (project_id, agent_user_id),
        CONSTRAINT agent_project_scopes_role_check
          CHECK (scoped_role IN ('admin', 'contributor', 'commenter', 'viewer')),
        CONSTRAINT agent_project_scopes_workspace_fkey
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
        CONSTRAINT agent_project_scopes_project_fkey
          FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
        CONSTRAINT agent_project_scopes_agent_user_fkey
          FOREIGN KEY (agent_user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT agent_project_scopes_owner_user_fkey
          FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT agent_project_scopes_blocked_by_fkey
          FOREIGN KEY (blocked_by_id) REFERENCES users (id) ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX idx_aps_workspace_id ON agent_project_scopes (workspace_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_aps_project_id ON agent_project_scopes (project_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_aps_agent_user_id ON agent_project_scopes (agent_user_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_aps_owner_user_id ON agent_project_scopes (owner_user_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_aps_blocked_by_id ON agent_project_scopes (blocked_by_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    // 1. Drop agent_project_scopes first
    await queryRunner.query(`
      DROP TABLE IF EXISTS agent_project_scopes
    `);

    // 2. Refuse to delete child bot rows if any work item or session references them,
    //    otherwise clean unreferenced child bot rows before dropping owner_user_id.
    const referencedBots = (await queryRunner.query(`
      SELECT count(*)::int AS count
      FROM users u
      WHERE u.is_bot = true
        AND u.owner_user_id IS NOT NULL
        AND (
          EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)
          OR EXISTS (
            SELECT 1 FROM work_items w
            WHERE w.created_by_id = u.id
               OR w.updated_by_id = u.id
          )
        )
    `)) as { count: number }[];
    if ((referencedBots[0]?.count ?? 0) > 0) {
      throw new Error(
        `Cannot revert AddHumanSponsoredAiAgents: ${referencedBots[0]!.count} child AI agent rows are referenced by work_items or sessions.`,
      );
    }

    await queryRunner.query(`
      DELETE FROM users WHERE is_bot = true AND owner_user_id IS NOT NULL
    `);

    // 3. Revert users constraints, indexes, and owner_user_id column (never dropping users)
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_bot_owner_check
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_owner_user_id_fkey
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS users_username_lower_key
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS users_owner_user_id_idx
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP COLUMN IF EXISTS owner_user_id
    `);
  }
}
