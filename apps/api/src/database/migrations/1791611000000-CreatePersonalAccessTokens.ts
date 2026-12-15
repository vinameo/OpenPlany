// Agent Personal Access Tokens (Change 0002: personal_access_tokens).
// Hand-written migration: do not regenerate with migration:generate.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePersonalAccessTokens1791611000000 implements MigrationInterface {
  name = 'CreatePersonalAccessTokens1791611000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    // 1. Pre-checks (PS4, L16)
    const existingTable = await queryRunner.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'personal_access_tokens'`,
    );
    if (existingTable.length > 0) {
      throw new Error(
        'Cannot create personal_access_tokens: table already exists.',
      );
    }

    // 2. Create personal_access_tokens. Soft-revoke retention (S3, S5): rows
    //    are never hard-deleted on revocation — revoked_at/revoked_by_id/
    //    revoke_reason preserve the forensic audit trail.
    await queryRunner.query(`
      CREATE TABLE personal_access_tokens (
        id            uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
        agent_user_id uuid         NOT NULL,
        owner_user_id uuid         NOT NULL,
        name          varchar(100) NOT NULL,
        token_prefix  varchar(15)  NOT NULL,
        token_hash    char(64)     NOT NULL,
        expires_at    timestamptz  NOT NULL,
        last_used_at  timestamptz,
        last_used_ip  varchar(45),
        revoked_at    timestamptz,
        revoked_by_id uuid,
        revoke_reason varchar(32),
        created_at    timestamptz  NOT NULL DEFAULT now(),

        CONSTRAINT personal_access_tokens_hash_key UNIQUE (token_hash),
        CONSTRAINT personal_access_tokens_expiry_check
          CHECK (
            expires_at > created_at
            AND expires_at <= created_at + interval '366 days'
          ),
        CONSTRAINT personal_access_tokens_reason_check
          CHECK (
            revoke_reason IS NULL
            OR revoke_reason IN ('owner_revoked', 'admin_emergency', 'cascade')
          ),
        CONSTRAINT personal_access_tokens_agent_user_fkey
          FOREIGN KEY (agent_user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT personal_access_tokens_owner_user_fkey
          FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT personal_access_tokens_revoked_by_fkey
          FOREIGN KEY (revoked_by_id) REFERENCES users (id) ON DELETE SET NULL
      )
    `);

    // 3. Full indexes on every FK column (partial indexes do not serve FK
    //    lookups — PS4) plus the B-tree token_prefix index for incident
    //    response lookups.
    await queryRunner.query(`
      CREATE INDEX idx_pat_agent_user_id ON personal_access_tokens (agent_user_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_pat_owner_user_id ON personal_access_tokens (owner_user_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_pat_revoked_by_id ON personal_access_tokens (revoked_by_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_pat_token_prefix ON personal_access_tokens (token_prefix)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    // The whole table belongs to this migration: drop it (never users).
    await queryRunner.query(`DROP TABLE IF EXISTS personal_access_tokens`);
  }
}
