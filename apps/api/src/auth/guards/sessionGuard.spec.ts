import { type ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { PatAuthService } from '../../aiAgents/patAuth.service.js';
import { ApiException } from '../../common/apiException.js';
import {
  FakeClock,
  FakeLoginAttemptsRepository,
  FakePasswordHasher,
  FakeRateLimiter,
  FakeSessionsRepository,
  FakeUsersRepository,
  makeSession,
  makeUser,
  NOW,
} from '../../../test/fakes/authFakes.js';
import { AuthService } from '../auth.service.js';
import { AllowAgentPat } from '../allowAgentPat.decorator.js';
import { AllowResetOnlySession } from '../currentUser.decorator.js';
import { SessionCookie } from '../sessionCookie.js';
import { SessionIssuer } from '../sessionIssuer.js';
import { SessionGuard } from './sessionGuard.js';

const COOKIE = 'op_session';
const VALID_PAT = 'op_pat_A'.padEnd(50, 'a');

class PlainController {
  handler(): void {}
}

class ResetController {
  @AllowResetOnlySession()
  handler(): void {}
}

class AgentController {
  @AllowAgentPat()
  handler(): void {}
}

function setup() {
  const sessions = new FakeSessionsRepository();
  const config = new ConfigService({
    AUTH_HMAC_SECRET: 'test-secret-that-is-at-least-32-characters',
    SESSION_TTL_DAYS: 7,
    SESSION_ABSOLUTE_TTL_DAYS: 30,
    SESSION_COOKIE_SECURE: false,
    NODE_ENV: 'test',
  });
  const authService = new AuthService(
    new FakeUsersRepository(),
    sessions,
    new FakeLoginAttemptsRepository(),
    new FakePasswordHasher(),
    new FakeRateLimiter(),
    new FakeClock(),
    new SessionIssuer(config),
    config,
  );
  const patAuth = { authenticate: vi.fn() };
  const sessionCookie = new SessionCookie(config);
  const guard = new SessionGuard(
    authService,
    sessionCookie,
    new Reflector(),
    patAuth as unknown as PatAuthService,
  );
  return { guard, sessions, patAuth, sessionCookie };
}

function contextFor(
  controller: new () => object,
  cookies: Record<string, string>,
  headers: Record<string, string> = {},
) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  const request = {
    cookies,
    header: (name: string) => normalizedHeaders.get(name.toLowerCase()),
    ip: '203.0.113.9',
    requestId: 'req-1',
  } as unknown as Request;
  const cookie = vi.fn();
  const clearCookie = vi.fn();
  const response = { cookie, clearCookie } as unknown as Response;
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
    getHandler: () => controller.prototype.handler,
    getClass: () => controller,
  } as unknown as ExecutionContext;
  return { context, request, cookie, clearCookie };
}

async function expectApiError(
  promise: Promise<unknown>,
  status: HttpStatus,
  code: string,
): Promise<void> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ApiException);
  expect((error as ApiException).getStatus()).toBe(status);
  expect((error as ApiException).code).toBe(code);
}

describe('SessionGuard', () => {
  it('throws UNAUTHENTICATED without a cookie', async () => {
    const { guard } = setup();
    const { context, clearCookie } = contextFor(PlainController, {});

    await expectApiError(
      guard.canActivate(context),
      HttpStatus.UNAUTHORIZED,
      'UNAUTHENTICATED',
    );
    expect(clearCookie).not.toHaveBeenCalled();
  });

  it('clears a cookie that maps to no live session', async () => {
    const { guard } = setup();
    const { context, clearCookie } = contextFor(PlainController, {
      [COOKIE]: 'stale-token',
    });

    await expectApiError(
      guard.canActivate(context),
      HttpStatus.UNAUTHORIZED,
      'UNAUTHENTICATED',
    );
    expect(clearCookie).toHaveBeenCalledWith(COOKIE, expect.any(Object));
  });

  it('does not clear a cookie that maps to a revoked session (AC-27)', async () => {
    const { guard, sessions } = setup();
    sessions.lookupResult = { status: 'revoked' };
    const { context, clearCookie } = contextFor(PlainController, {
      [COOKIE]: 'revoked-token',
    });

    await expectApiError(
      guard.canActivate(context),
      HttpStatus.UNAUTHORIZED,
      'UNAUTHENTICATED',
    );
    expect(clearCookie).not.toHaveBeenCalled();
  });

  it('does not refresh or clear cookie when touch fails due to concurrent revocation', async () => {
    const { guard, sessions } = setup();
    sessions.active = {
      session: makeSession({
        lastUsedAt: new Date(NOW.getTime() - 10 * 60_000),
      }),
      user: makeUser(),
    };
    sessions.failTouch = true;
    const { context, cookie, clearCookie } = contextFor(PlainController, {
      [COOKIE]: 'token',
    });

    await expectApiError(
      guard.canActivate(context),
      HttpStatus.UNAUTHORIZED,
      'UNAUTHENTICATED',
    );
    expect(cookie).not.toHaveBeenCalled();
    expect(clearCookie).not.toHaveBeenCalled();
  });

  it('attaches the user of a live session to the request', async () => {
    const { guard, sessions } = setup();
    sessions.active = { session: makeSession(), user: makeUser() };
    const { context, request } = contextFor(PlainController, {
      [COOKIE]: 'token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(request.auth).toEqual({
      actorKind: 'human',
      userId: 'user-1',
      ownerUserId: null,
      patId: null,
      isResetOnly: false,
      isInstanceAdmin: false,
    });
  });

  it('attaches isInstanceAdmin: true when the user is a superuser', async () => {
    const { guard, sessions } = setup();
    sessions.active = {
      session: makeSession(),
      user: makeUser({ isSuperuser: true }),
    };
    const { context, request } = contextFor(PlainController, {
      [COOKIE]: 'token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(request.auth?.isInstanceAdmin).toBe(true);
  });

  it('refreshes the cookie when the session expiry slid', async () => {
    const { guard, sessions } = setup();
    sessions.active = {
      session: makeSession({
        lastUsedAt: new Date(NOW.getTime() - 10 * 60_000),
      }),
      user: makeUser(),
    };
    const { context, cookie } = contextFor(PlainController, {
      [COOKIE]: 'token',
    });

    await guard.canActivate(context);

    expect(cookie).toHaveBeenCalledWith(COOKIE, 'token', expect.any(Object));
  });

  it('refuses a reset-only session with PASSWORD_RESET_REQUIRED', async () => {
    const { guard, sessions } = setup();
    sessions.active = {
      session: makeSession({ isResetOnly: true }),
      user: makeUser(),
    };
    const { context } = contextFor(PlainController, { [COOKIE]: 'token' });

    await expectApiError(
      guard.canActivate(context),
      HttpStatus.FORBIDDEN,
      'PASSWORD_RESET_REQUIRED',
    );
  });

  it('lets a reset-only session through a handler that opts in', async () => {
    const { guard, sessions } = setup();
    sessions.active = {
      session: makeSession({ isResetOnly: true }),
      user: makeUser(),
    };
    const { context, request } = contextFor(ResetController, {
      [COOKIE]: 'token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(request.auth?.isResetOnly).toBe(true);
  });

  it('TC06: rejects malformed Authorization headers on the Bearer branch without touching the cookie or calling PatAuthService', async () => {
    const { guard, sessions, patAuth, sessionCookie } = setup();
    sessions.active = {
      session: makeSession(),
      user: makeUser({ isSuperuser: true }),
    };
    const readSpy = vi.spyOn(sessionCookie, 'read');
    const malformed = [
      'Basic abc',
      'Bearer op_pat_invalid',
      `Bearer op_pat_${'a'.repeat(42)}`,
      `Bearer op_pat_${'a'.repeat(44)}`,
      VALID_PAT.replace('Bearer ', ''),
    ];

    for (const authorization of malformed) {
      const { context, cookie, clearCookie } = contextFor(
        PlainController,
        { [COOKIE]: 'valid-cookie' },
        { Authorization: authorization },
      );
      await expectApiError(
        guard.canActivate(context),
        HttpStatus.UNAUTHORIZED,
        'UNAUTHENTICATED',
      );
      expect(cookie).not.toHaveBeenCalled();
      expect(clearCookie).not.toHaveBeenCalled();
    }
    expect(readSpy).not.toHaveBeenCalled();
    expect(patAuth.authenticate).not.toHaveBeenCalled();
  });

  it('TC06: rejects a well-formed invalid Bearer PAT with 401 while a valid admin cookie is present, with zero Set-Cookie and zero cookie reads', async () => {
    const { guard, sessions, patAuth, sessionCookie } = setup();
    sessions.active = {
      session: makeSession(),
      user: makeUser({ isSuperuser: true }),
    };
    patAuth.authenticate.mockResolvedValue({ kind: 'invalid' });
    const readSpy = vi.spyOn(sessionCookie, 'read');
    const setSpy = vi.spyOn(sessionCookie, 'set');
    const clearSpy = vi.spyOn(sessionCookie, 'clear');
    const { context, cookie, clearCookie } = contextFor(
      AgentController,
      { [COOKIE]: 'admin-cookie' },
      { Authorization: `Bearer ${VALID_PAT}` },
    );

    await expectApiError(
      guard.canActivate(context),
      HttpStatus.UNAUTHORIZED,
      'UNAUTHENTICATED',
    );
    expect(cookie).not.toHaveBeenCalled();
    expect(clearCookie).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(patAuth.authenticate).toHaveBeenCalledWith(VALID_PAT, {
      ip: '203.0.113.9',
      requestId: 'req-1',
    });
  });

  it('TC09: rejects a valid Bearer PAT with 403 AGENT_TOKEN_NOT_ALLOWED on routes without @AllowAgentPat()', async () => {
    const { guard, sessions, patAuth } = setup();
    sessions.active = {
      session: makeSession(),
      user: makeUser({ isSuperuser: true }),
    };
    const { context, cookie, clearCookie } = contextFor(
      PlainController,
      { [COOKIE]: 'admin-cookie' },
      { Authorization: `Bearer ${VALID_PAT}` },
    );

    await expectApiError(
      guard.canActivate(context),
      HttpStatus.FORBIDDEN,
      'AGENT_TOKEN_NOT_ALLOWED',
    );
    expect(patAuth.authenticate).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(clearCookie).not.toHaveBeenCalled();
  });

  it('TC07: authenticates a valid Bearer PAT strictly as the scoped agent (isInstanceAdmin false) and ignores the admin cookie', async () => {
    const { guard, sessions, patAuth, sessionCookie } = setup();
    sessions.active = {
      session: makeSession(),
      user: makeUser({ isSuperuser: true }),
    };
    patAuth.authenticate.mockResolvedValue({
      kind: 'ok',
      tokenHash: 'hash',
      auth: {
        patId: 'pat-1',
        agentUserId: 'agent-1',
        agentHandle: 'binh.coder-1',
        ownerUserId: 'owner-1',
        expiresAtMs: Date.now() + 60_000,
      },
    });
    const readSpy = vi.spyOn(sessionCookie, 'read');
    const setSpy = vi.spyOn(sessionCookie, 'set');
    const clearSpy = vi.spyOn(sessionCookie, 'clear');
    const { context, request, cookie, clearCookie } = contextFor(
      AgentController,
      { [COOKIE]: 'admin-cookie' },
      { Authorization: `Bearer ${VALID_PAT}` },
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.auth).toEqual({
      actorKind: 'agent',
      userId: 'agent-1',
      ownerUserId: 'owner-1',
      patId: 'pat-1',
      isResetOnly: false,
      isInstanceAdmin: false,
    });
    expect(cookie).not.toHaveBeenCalled();
    expect(clearCookie).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it('TC11: maps a loop-tripped PAT outcome to 429 AGENT_LOOP_DETECTED with Retry-After seconds', async () => {
    const { guard, patAuth } = setup();
    patAuth.authenticate.mockResolvedValue({
      kind: 'loop_tripped',
      retryAfterSeconds: 58,
    });
    const { context, request } = contextFor(
      AgentController,
      {},
      { Authorization: `Bearer ${VALID_PAT}` },
    );

    const error: unknown = await guard.canActivate(context).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ApiException);
    expect((error as ApiException).getStatus()).toBe(429);
    expect((error as ApiException).code).toBe('AGENT_LOOP_DETECTED');
    expect((error as ApiException).retryAfterSeconds).toBe(58);
    expect(request.auth).toBeUndefined();
  });

  it('maps a rate-limited PAT outcome to 429 PAT_RATE_LIMITED with Retry-After seconds', async () => {
    const { guard, patAuth } = setup();
    patAuth.authenticate.mockResolvedValue({
      kind: 'rate_limited',
      retryAfterSeconds: 42,
    });
    const { context, request } = contextFor(
      AgentController,
      {},
      { Authorization: `Bearer ${VALID_PAT}` },
    );

    const error: unknown = await guard.canActivate(context).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ApiException);
    expect((error as ApiException).getStatus()).toBe(429);
    expect((error as ApiException).code).toBe('PAT_RATE_LIMITED');
    expect((error as ApiException).retryAfterSeconds).toBe(42);
    expect(request.auth).toBeUndefined();
  });
});
