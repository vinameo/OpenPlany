// Instance admin hold on AI agents (Change 0005: users.admin_deactivated_at/by_id).
// Hand-written migration: do not regenerate with migration:generate.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAdminAgentHold1791610900000 implements MigrationInterface {
  name = 'AddAdminAgentHold1791610900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    // 1. Pre-checks (PS4, L16)
    const existingCol = await queryRunner.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'admin_deactivated_at'`,
    );
    if (existingCol.length > 0) {
      throw new Error(
        'Cannot create users.admin_deactivated_at: column already exists.',
      );
    }

    // 2. Add the hold columns, the FK and the integrity check.
    //    A hold can only sit on an inactive bot row; no backfill.
    await queryRunner.query(`
      ALTER TABLE users
        ADD COLUMN admin_deactivated_at timestamptz,
        ADD COLUMN admin_deactivated_by_id uuid,
        ADD CONSTRAINT users_admin_deactivated_by_id_fkey
          FOREIGN KEY (admin_deactivated_by_id) REFERENCES users (id) ON DELETE SET NULL,
        ADD CONSTRAINT users_admin_hold_check
          CHECK (
            admin_deactivated_at IS NULL
            OR (is_bot = true AND is_active = false)
          )
    `);

    // 3. Full FK index (partial indexes do not serve FK lookups)
    await queryRunner.query(`
      CREATE INDEX users_admin_deactivated_by_id_idx ON users (admin_deactivated_by_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    // Drop the check, the FK index, the FK and both columns (never dropping users).
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_admin_hold_check
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_admin_deactivated_by_id_fkey
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS users_admin_deactivated_by_id_idx
    `);
    await queryRunner.query(`
      ALTER TABLE users
        DROP COLUMN IF EXISTS admin_deactivated_at,
        DROP COLUMN IF EXISTS admin_deactivated_by_id
    `);
  }
}
