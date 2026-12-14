import request from 'supertest';
import { createE2eApp, type E2eApp } from './createE2eApp.js';
import {
  createUser,
  DEFAULT_E2E_ORIGIN as ORIGIN,
  signInCookie,
} from './helpers/e2eUsers.js';

/**
 * Admin hold on AI agents (Change 0005, TC01–TC04): a deactivation by an
 * Instance admin is a sticky hold only that admin can lift, and both list
 * responses expose it.
 */
describe('Admin hold on AI Agents (TC01–TC04)', () => {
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

  async function seedHeldAgent() {
    const adminId = await createUser(e2e, 'inst-admin@openplany.dev', {
      is_superuser: true,
    });
    const adminCookie = await signInCookie(e2e, 'inst-admin@openplany.dev');
    const ownerId = await createUser(e2e, 'owner@openplany.dev');
    const ownerCookie = await signInCookie(e2e, 'owner@openplany.dev');

    const created = await http()
      .post('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ handle: 'owner.coder-1', displayName: 'Owner Coder 1' })
      .expect(201);
    const agentId = created.body.id as string;
    // A fresh agent reports no admin hold: the hold columns are initialised
    // null on create, so the POST response must not read undefined as a hold.
    expect(created.body.deactivatedByAdmin).toBe(false);

    return { adminId, adminCookie, ownerId, ownerCookie, agentId };
  }

  async function adminDeactivate(
    adminCookie: string,
    agentId: string,
  ): Promise<request.Response> {
    return http()
      .patch(`/api/admin/ai-agents/${agentId}/status`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);
  }

  it('TC01: owner {isActive:true, displayName} on a held agent -> 403 AGENT_DEACTIVATED_BY_ADMIN and nothing written', async () => {
    const { adminCookie, ownerCookie, agentId } = await seedHeldAgent();
    const deactivated = await adminDeactivate(adminCookie, agentId);
    expect(deactivated.body.adminDeactivatedAt).toBeTypeOf('string');

    const heldStamp = await e2e.dataSource.query<
      { admin_deactivated_at: Date; admin_deactivated_by_id: string }[]
    >(
      `SELECT admin_deactivated_at, admin_deactivated_by_id FROM users WHERE id = $1`,
      [agentId],
    );

    const refused = await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: true, displayName: 'Hijacked Name' })
      .expect(403);
    expect(refused.body.code).toBe('AGENT_DEACTIVATED_BY_ADMIN');

    // Neither is_active nor display_name changed, and the stamp is untouched
    const after = await e2e.dataSource.query<
      {
        is_active: boolean;
        display_name: string;
        admin_deactivated_at: Date;
        admin_deactivated_by_id: string;
      }[]
    >(
      `SELECT is_active, display_name, admin_deactivated_at, admin_deactivated_by_id FROM users WHERE id = $1`,
      [agentId],
    );
    expect(after[0]!.is_active).toBe(false);
    expect(after[0]!.display_name).toBe('Owner Coder 1');
    expect(after[0]!.admin_deactivated_at).toEqual(
      heldStamp[0]!.admin_deactivated_at,
    );
    expect(after[0]!.admin_deactivated_by_id).toBe(
      heldStamp[0]!.admin_deactivated_by_id,
    );
  });

  it('TC02: displayName-only and {isActive:false} edits on a held agent stay allowed', async () => {
    const { adminCookie, ownerCookie, agentId } = await seedHeldAgent();
    await adminDeactivate(adminCookie, agentId);

    const renamed = await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ displayName: 'Renamed Coder' })
      .expect(200);
    expect(renamed.body.displayName).toBe('Renamed Coder');
    expect(renamed.body.isActive).toBe(false);
    expect(renamed.body.deactivatedByAdmin).toBe(true);

    const pausedAgain = await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);
    expect(pausedAgain.body.isActive).toBe(false);
    expect(pausedAgain.body.deactivatedByAdmin).toBe(true);

    // The hold stays set after both allowed edits
    const held = await e2e.dataSource.query<{ admin_deactivated_at: Date }[]>(
      `SELECT admin_deactivated_at FROM users WHERE id = $1`,
      [agentId],
    );
    expect(held[0]!.admin_deactivated_at).not.toBeNull();
  });

  it('TC03: admin deactivation of an owner-paused agent still stamps; admin activation clears both columns; owner toggles freely afterwards', async () => {
    const { adminId, adminCookie, ownerCookie, agentId } =
      await seedHeldAgent();

    // Owner pauses first
    await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);
    const unstamped = await e2e.dataSource.query<
      { admin_deactivated_at: Date | null }[]
    >(`SELECT admin_deactivated_at FROM users WHERE id = $1`, [agentId]);
    expect(unstamped[0]!.admin_deactivated_at).toBeNull();

    // Admin deactivation of the already paused agent still stamps the hold
    await adminDeactivate(adminCookie, agentId);
    const stamped = await e2e.dataSource.query<
      {
        admin_deactivated_at: Date | null;
        admin_deactivated_by_id: string | null;
      }[]
    >(
      `SELECT admin_deactivated_at, admin_deactivated_by_id FROM users WHERE id = $1`,
      [agentId],
    );
    expect(stamped[0]!.admin_deactivated_at).not.toBeNull();
    expect(stamped[0]!.admin_deactivated_by_id).toBe(adminId);

    // Owner still cannot reactivate while held
    await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: true })
      .expect(403);

    // Repeated admin deactivation keeps the original stamp
    const originalStamp = stamped[0]!.admin_deactivated_at;
    await adminDeactivate(adminCookie, agentId);
    const kept = await e2e.dataSource.query<
      { admin_deactivated_at: Date | null }[]
    >(`SELECT admin_deactivated_at FROM users WHERE id = $1`, [agentId]);
    expect(kept[0]!.admin_deactivated_at).toEqual(originalStamp);

    // Admin activation clears both columns and reactivates
    const activated = await http()
      .patch(`/api/admin/ai-agents/${agentId}/status`)
      .set('Cookie', adminCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: true })
      .expect(200);
    expect(activated.body.isActive).toBe(true);
    expect(activated.body.adminDeactivatedAt).toBeNull();

    const cleared = await e2e.dataSource.query<
      {
        is_active: boolean;
        admin_deactivated_at: Date | null;
        admin_deactivated_by_id: string | null;
      }[]
    >(
      `SELECT is_active, admin_deactivated_at, admin_deactivated_by_id FROM users WHERE id = $1`,
      [agentId],
    );
    expect(cleared[0]!.is_active).toBe(true);
    expect(cleared[0]!.admin_deactivated_at).toBeNull();
    expect(cleared[0]!.admin_deactivated_by_id).toBeNull();

    // The owner can pause and resume freely again
    await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: false })
      .expect(200);
    const resumed = await http()
      .patch(`/api/users/me/ai-agents/${agentId}`)
      .set('Cookie', ownerCookie)
      .set('Origin', ORIGIN)
      .send({ isActive: true })
      .expect(200);
    expect(resumed.body.isActive).toBe(true);
    expect(resumed.body.deactivatedByAdmin).toBe(false);
  });

  it('TC04: owner list reports deactivatedByAdmin:true and admin list reports adminDeactivatedAt', async () => {
    const { adminCookie, ownerCookie, agentId } = await seedHeldAgent();

    // Unheld agent exposes deactivatedByAdmin:false / adminDeactivatedAt:null
    const ownerListBefore = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(ownerListBefore.body.items[0]).toMatchObject({
      id: agentId,
      deactivatedByAdmin: false,
    });

    const adminListBefore = await http()
      .get('/api/admin/ai-agents')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(adminListBefore.body.items[0]).toMatchObject({
      id: agentId,
      adminDeactivatedAt: null,
    });

    await adminDeactivate(adminCookie, agentId);

    const ownerListAfter = await http()
      .get('/api/users/me/ai-agents')
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(ownerListAfter.body.items[0]).toMatchObject({
      id: agentId,
      isActive: false,
      deactivatedByAdmin: true,
    });

    const adminListAfter = await http()
      .get('/api/admin/ai-agents')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(adminListAfter.body.items[0]).toMatchObject({
      id: agentId,
      adminDeactivatedAt: expect.any(String),
    });
  });
});
