import request from 'supertest';
import type { Response } from 'supertest';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  DEFAULT_E2E_PASSWORD,
  signInCookie,
} from './helpers/e2eUsers.js';

describe('Personal AI Agents API (/api/users/me/ai-agents, TC01–TC06, TC10–TC16)', () => {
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

  it('TC01–TC06: enforces exact handle (4..64) and displayName (1..80, no control chars) boundaries on HTTP POST', async () => {
    await createUser(e2e, 'bounds@openplany.dev');
    const cookie = await signInCookie(e2e, 'bounds@openplany.dev');

    // TC01 + TC05: 4-char normalized handle & 1-char displayName accepted
    const minRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle: '  A.B1  ', displayName: '  A  ' })
      .expect(201);
    expect(minRes.body.handle).toBe('a.b1');
    expect(minRes.body.displayName).toBe('A');

    // TC03 + TC05: 64-char handle & 80-char displayName accepted
    const handle64 = `a${'b'.repeat(30)}.${'c'.repeat(31)}1`;
    const name80 = 'A'.repeat(80);
    const maxRes = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle: handle64, displayName: name80 })
      .expect(201);
    expect(maxRes.body.handle).toBe(handle64);
    expect(maxRes.body.displayName).toBe(name80);

    // TC02 & TC04: 3-char, 65-char, dotless, consecutive dots, trailing separator -> AGENT_HANDLE_INVALID
    for (const invalidHandle of [
      'a.b',
      `a${'b'.repeat(30)}.${'c'.repeat(32)}1`,
      'binhcoder',
      'binh..coder',
      'binh.coder-',
    ]) {
      const res = await http()
        .post('/api/users/me/ai-agents')
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .send({ handle: invalidHandle, displayName: 'Valid Name' })
        .expect(400);
      expect(res.body.code).toBe('AGENT_HANDLE_INVALID');
    }

    // TC06: empty, 81-char, and control-char displayName -> 400 VALIDATION_ERROR on field displayName
    for (const invalidName of ['   ', 'A'.repeat(81), 'Binh\u0000Bot']) {
      const res = await http()
        .post('/api/users/me/ai-agents')
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .send({ handle: 'valid.agent-99', displayName: invalidName })
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.fields?.displayName).toBeTypeOf('string');
    }
  });

  it('TC10 & TC11: lets an owner create up to the 20th AI agent slot and rejects the 21st with 422 AGENT_QUOTA_EXCEEDED', async () => {
    const ownerId = await createUser(e2e, 'binh@openplany.dev');
    const cookie = await signInCookie(e2e, 'binh@openplany.dev');

    // Seed 19 existing child AI agents (including an inactive one — inactive still counts toward quota)
    for (let i = 1; i <= 19; i++) {
      await e2e.dataSource.query(
        `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
         VALUES ('!bot-unusable', $1, NULL, $2, $3, true, true, $4)`,
        [`binh.coder-${i}`, `Binh Coder ${i}`, i !== 19, ownerId],
      );
    }

    // TC10: 20th agent succeeds with 201 Created
    const twentieth = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.coder-20', displayName: 'Binh Coder 20' })
      .expect(201);

    expect(twentieth.body).toMatchObject({
      handle: 'binh.coder-20',
      displayName: 'Binh Coder 20',
      isActive: true,
      enabledProjectCount: 0,
    });

    const dbRows = await e2e.dataSource.query<
      {
        is_bot: boolean;
        owner_user_id: string;
        email: string | null;
        is_password_autoset: boolean;
        is_superuser: boolean;
        is_staff: boolean;
      }[]
    >(
      `SELECT is_bot, owner_user_id, email, is_password_autoset, is_superuser, is_staff
       FROM users WHERE id = $1`,
      [twentieth.body.id],
    );
    expect(dbRows[0]).toEqual({
      is_bot: true,
      owner_user_id: ownerId,
      email: null,
      is_password_autoset: true,
      is_superuser: false,
      is_staff: false,
    });

    // TC11: 21st agent rejected with 422 AGENT_QUOTA_EXCEEDED
    const twentyFirst = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.coder-21', displayName: 'Binh Coder 21' })
      .expect(422);

    expect(twentyFirst.body.code).toBe('AGENT_QUOTA_EXCEEDED');

    const countRows = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM users WHERE owner_user_id = $1 AND is_bot = true`,
      [ownerId],
    );
    expect(countRows[0]!.count).toBe(20);
  });

  it('TC12: prevents concurrent POST /api/users/me/ai-agents requests from exceeding quota 20 under owner row lock (L11)', async () => {
    const ownerId = await createUser(e2e, 'race@openplany.dev');
    const cookie = await signInCookie(e2e, 'race@openplany.dev');

    for (let i = 1; i <= 19; i++) {
      await e2e.dataSource.query(
        `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
         VALUES ('!bot-unusable', $1, NULL, $2, true, true, true, $3)`,
        [`race.seed-${i}`, `Race Seed ${i}`, ownerId],
      );
    }

    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        http()
          .post('/api/users/me/ai-agents')
          .set('Cookie', cookie)
          .set('Origin', ORIGIN)
          .send({
            handle: `race.concurrent-${n}`,
            displayName: `Concurrent ${n}`,
          }),
      ),
    );

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 422, 422, 422, 422]);

    const rejected = responses.filter((r) => r.status === 422);
    for (const res of rejected) {
      expect(res.body.code).toBe('AGENT_QUOTA_EXCEEDED');
    }

    const countRows = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM users WHERE owner_user_id = $1 AND is_bot = true`,
      [ownerId],
    );
    expect(countRows[0]!.count).toBe(20);
  });

  it('TC11 regression: anonymised (masked_at) owned agents stay hidden from GET and never consume the 20-agent quota', async () => {
    const ownerId = await createUser(e2e, 'anon-owner@openplany.dev');
    const cookie = await signInCookie(e2e, 'anon-owner@openplany.dev');

    // 19 visible child agents
    for (let i = 1; i <= 19; i++) {
      await e2e.dataSource.query(
        `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
         VALUES ('!bot-unusable', $1, NULL, $2, true, true, true, $3)`,
        [`anon.seed-${i}`, `Anon Seed ${i}`, ownerId],
      );
    }

    // 1 anonymised child agent: is_active stays true but masked_at is set,
    // so it is invisible to the owner and never counts toward the quota.
    await e2e.dataSource.query(
      `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id, masked_at)
       VALUES ('!bot-unusable', $1, NULL, $2, true, true, true, $3, now())`,
      ['anon.wiped-bot', 'Anon Wiped Bot', ownerId],
    );

    const listed = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .expect(200);
    const listedHandles = (listed.body.items as { handle: string }[]).map(
      (a) => a.handle,
    );
    expect(listedHandles).toHaveLength(19);
    expect(listedHandles).not.toContain('anon.wiped-bot');

    // Boundary: 19 visible + 1 masked -> the 20th visible slot is still free (201 Created)
    await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'anon.coder-20', displayName: 'Anon Coder 20' })
      .expect(201);

    // The 21st visible agent is still rejected: masked rows never count
    const twentyFirst = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'anon.coder-21', displayName: 'Anon Coder 21' })
      .expect(422);
    expect(twentyFirst.body.code).toBe('AGENT_QUOTA_EXCEEDED');

    const countRows = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM users WHERE owner_user_id = $1 AND is_bot = true AND masked_at IS NULL`,
      [ownerId],
    );
    expect(countRows[0]!.count).toBe(20);
  });

  it('TC13: rejects case-insensitive duplicate handle across owners with 409 AGENT_HANDLE_TAKEN', async () => {
    await createUser(e2e, 'user-a@openplany.dev');
    await createUser(e2e, 'user-b@openplany.dev');
    const cookieA = await signInCookie(e2e, 'user-a@openplany.dev');
    const cookieB = await signInCookie(e2e, 'user-b@openplany.dev');

    await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.coder-1', displayName: 'Binh Coder 1' })
      .expect(201);

    const dup = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookieB)
      .set('Origin', ORIGIN)
      .send({ handle: '  Binh.Coder-1 ', displayName: 'Clone' })
      .expect(409);

    expect(dup.body.code).toBe('AGENT_HANDLE_TAKEN');
    expect(dup.body.fields?.handle).toBeTypeOf('string');
  });

  it('TC13: maps concurrent same-handle creations from different owners to one 201 and 409 AGENT_HANDLE_TAKEN with zero 5xx and exactly one persisted row', async () => {
    const emails = [1, 2, 3, 4, 5].map(
      (n) => `handle-race-${n}@openplany.dev`,
    );
    const cookies: string[] = [];
    for (const email of emails) {
      await createUser(e2e, email);
      cookies.push(await signInCookie(e2e, email));
    }
    const seedOwnerId = await createUser(
      e2e,
      'handle-race-seed@openplany.dev',
    );

    // Park every concurrent creation on an uncommitted duplicate handle, then
    // roll the seed row back so the five inserts race each other on
    // users_username_lower_key: the losers hit the PostgreSQL unique violation,
    // which must map to 409 AGENT_HANDLE_TAKEN, never a 500.
    const queryRunner = e2e.dataSource.createQueryRunner();
    await queryRunner.connect();
    let responsesPromise: Promise<Response[]>;
    try {
      await queryRunner.startTransaction();
      await queryRunner.query(
        `INSERT INTO users (password, username, email, display_name, is_active, is_bot, is_password_autoset, owner_user_id)
         VALUES ('!bot-unusable', $1, NULL, $2, true, true, true, $3)`,
        ['race.handle-clash', 'Race Seed Bot', seedOwnerId],
      );
      const xactRows: { xid: string }[] = await queryRunner.query(
        `SELECT pg_current_xact_id()::text AS xid`,
      );
      const holderXid = xactRows[0]!.xid;

      responsesPromise = Promise.all(
        cookies.map((cookie, index) =>
          http()
            .post('/api/users/me/ai-agents')
            .set('Cookie', cookie)
            .set('Origin', ORIGIN)
            .send({
              handle: 'race.handle-clash',
              displayName: `Handle Race ${index + 1}`,
            }),
        ),
      );

      // Wait until all five inserts are queued on the uncommitted row.
      const deadline = Date.now() + 8_000;
      for (;;) {
        const waiterRows: { count: number }[] = await queryRunner.query(
          `SELECT count(*)::int AS count FROM pg_locks
           WHERE locktype = 'transactionid' AND transactionid = $1::xid AND NOT granted`,
          [holderXid],
        );
        if (waiterRows[0]!.count >= cookies.length) break;
        if (Date.now() > deadline) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    } finally {
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
    }

    // Rolling back releases the parked inserts to race each other: exactly one
    // winner commits (201) while every loser gets the unique-violation mapping.
    const responses = await responsesPromise;
    expect(responses).toHaveLength(5);
    const created = responses.filter((r) => r.status === 201);
    const rejected = responses.filter((r) => r.status === 409);
    expect(created).toHaveLength(1);
    expect(rejected).toHaveLength(4);

    // Zero 5xx: every response is the single 201 or a 409 conflict.
    for (const res of responses) {
      expect(res.status).toBeLessThan(500);
    }
    for (const res of rejected) {
      expect(res.body.code).toBe('AGENT_HANDLE_TAKEN');
      expect(res.body.fields?.handle).toBeTypeOf('string');
    }

    const countRows = await e2e.dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM users WHERE username = $1 AND is_bot = true`,
      ['race.handle-clash'],
    );
    expect(countRows[0]!.count).toBe(1);
  });

  it('TC14: excludes child AI agents from /api/admin/users, member-candidates, and web sign-in', async () => {
    await createUser(e2e, 'admin-dir@openplany.dev', {
      is_superuser: true,
    });
    const adminCookie = await signInCookie(e2e, 'admin-dir@openplany.dev');

    await createUser(e2e, 'binh@openplany.dev', {
      displayName: 'Binh Employee',
    });
    const binhCookie = await signInCookie(e2e, 'binh@openplany.dev');

    const createdBot = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', binhCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'binh.coder-1', displayName: 'Binh Bot Coder' })
      .expect(201);

    const wsRes = await http()
      .post('/api/workspaces')
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({
        name: 'Dir Check',
        slug: 'dir-check',
        organizationSize: '2-10',
      })
      .expect(201);

    // Absent from /api/admin/users
    const adminUsersRes = await http()
      .get('/api/admin/users')
      .set('Cookie', adminCookie)
      .expect(200);
    const adminUserIds = (adminUsersRes.body.items as { id: string }[]).map(
      (u) => u.id,
    );
    expect(adminUserIds).not.toContain(createdBot.body.id);

    // Absent from /api/workspaces/:slug/member-candidates?email=binh
    const candRes = await http()
      .get(`/api/workspaces/${wsRes.body.slug as string}/member-candidates`)
      .query({ email: 'binh' })
      .set('Cookie', adminCookie)
      .expect(200);
    const candIds = (candRes.body.candidates as { id: string }[]).map(
      (c) => c.id,
    );
    expect(candIds).not.toContain(createdBot.body.id);

    // Web sign-in rejected with 401
    await http()
      .post('/api/auth/sign-in')
      .set('Origin', ORIGIN)
      .send({ email: 'binh.coder-1@openplany.dev', password: DEFAULT_E2E_PASSWORD })
      .expect(401);
  });

  it('TC15 & TC16: lets owner update displayName/isActive with immutable handle, and isolates across owners with 404 AGENT_NOT_FOUND', async () => {
    await createUser(e2e, 'owner-a@openplany.dev');
    await createUser(e2e, 'owner-b@openplany.dev');
    const cookieA = await signInCookie(e2e, 'owner-a@openplany.dev');
    const cookieB = await signInCookie(e2e, 'owner-b@openplany.dev');

    const created = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ handle: 'alice.coder-1', displayName: 'Alice Coder' })
      .expect(201);
    const agentId = created.body.id as string;

    // Attempting to send `handle` on PATCH is rejected by forbidNonWhitelisted
    await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ handle: 'alice.renamed', displayName: 'New' })
      .expect(400);

    // TC15: Owner updates displayName and toggles isActive: false
    const patched = await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', cookieA)
      .set('Origin', ORIGIN)
      .send({ displayName: 'Binh Reviewer', isActive: false })
      .expect(200);
    expect(patched.body).toMatchObject({
      id: agentId,
      handle: 'alice.coder-1',
      displayName: 'Binh Reviewer',
      isActive: false,
    });

    const listed = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', cookieA)
      .expect(200);
    expect(listed.body).toMatchObject({
      maxQuota: 20,
      items: [
        {
          id: agentId,
          handle: 'alice.coder-1',
          displayName: 'Binh Reviewer',
          isActive: false,
          enabledProjectCount: 0,
        },
      ],
    });

    // TC16: Employee B cannot mutate Employee A's agent -> 404 AGENT_NOT_FOUND
    const crossPatch = await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', cookieB)
      .set('Origin', ORIGIN)
      .send({ displayName: 'Hijacked', isActive: true })
      .expect(404);
    expect(crossPatch.body.code).toBe('AGENT_NOT_FOUND');

    // Verify Employee A's agent remains untouched
    const verifyA = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', cookieA)
      .expect(200);
    expect(verifyA.body.items[0]).toMatchObject({
      displayName: 'Binh Reviewer',
      isActive: false,
    });
  });
});
