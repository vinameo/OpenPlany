import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { validateEnv } from '../config/env.validation.js';
import { buildDataSourceOptions } from '../database/dataSourceOptions.js';
import { Argon2PasswordHasher } from '../auth/passwordHasher.js';
import { User } from '../auth/entities/user.entity.js';
import { generateUsername } from '../admin/username.js';

// Only a throwaway database may be reset: its name must end in `_e2e`.
const E2E_DATABASE_NAME = /^[a-z0-9_]+_e2e$/;

/**
 * Prepares the database the web device tests (Playwright, apps/web/e2e) run
 * against: drops and recreates it, runs every migration, and creates one
 * instance admin per email given, all with the password in E2E_USER_PASSWORD.
 *
 *   NODE_ENV=test DATABASE_URL=…/openplany_e2e E2E_USER_PASSWORD=… \
 *     node dist/scripts/prepareDeviceE2e.js desktop-web@example.com …
 *
 * Refuses unless NODE_ENV is `test` and the database name ends in `_e2e`, so
 * it can never touch a development or production database.
 */
async function main(): Promise<void> {
  const env = validateEnv(process.env);
  const url = new URL(env.DATABASE_URL);
  const database = url.pathname.slice(1);
  if (env.NODE_ENV !== 'test' || !E2E_DATABASE_NAME.test(database)) {
    throw new Error(
      `Refusing to reset "${database}": needs NODE_ENV=test and a database name ending in _e2e`,
    );
  }

  const password = process.env.E2E_USER_PASSWORD ?? '';
  if (password.length < 8 || password.length > 128) {
    throw new Error('E2E_USER_PASSWORD must be 8–128 characters');
  }
  const emails = process.argv.slice(2).map((e) => e.trim().toLowerCase());
  if (emails.length === 0) {
    throw new Error('Usage: prepareDeviceE2e <email> [email…]');
  }

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new DataSource({ type: 'postgres', url: adminUrl.toString() });
  await admin.initialize();
  try {
    // The name was checked against E2E_DATABASE_NAME above.
    await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${database}`);
  } finally {
    await admin.destroy();
  }

  const dataSource = new DataSource(
    buildDataSourceOptions({
      DATABASE_URL: env.DATABASE_URL,
      DB_LOGGING: env.DB_LOGGING,
      DB_MIGRATIONS_RUN: false,
    }),
  );
  await dataSource.initialize();
  try {
    await dataSource.runMigrations();
    const hash = await new Argon2PasswordHasher().hash(password);
    await dataSource.getRepository(User).insert(
      emails.map((email) => ({
        email,
        username: generateUsername(),
        password: hash,
        displayName: email.split('@')[0],
        isEmailVerified: true,
        isSuperuser: true,
        isStaff: false,
      })),
    );
  } finally {
    await dataSource.destroy();
  }

  process.stderr.write(
    `Prepared ${database} with ${emails.length} instance admin(s)\n`,
  );
}

await main();
