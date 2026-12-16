import { type ExecutionContext, HttpStatus, Logger } from '@nestjs/common';
import type { ModuleRef, Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../test/fakes/authFakes.js';
import { InMemorySlidingWindowLimiter } from '../common/slidingWindowLimiter.js';
import { WRITE_LIMIT_KEY, type WriteLimit } from '../common/writeLimit.js';
import { WorkspaceWriteRateLimitGuard } from './workspaceWriteRateLimitGuard.js';

/** A guard for routes without writeLimit metadata: only the default limiter is used. */
function defaultGuard(
  limiter: InMemorySlidingWindowLimiter,
  clock: FakeClock,
): WorkspaceWriteRateLimitGuard {
  const reflector = { get: () => undefined } as unknown as Reflector;
  const moduleRef = {
    get: () => {
      throw new Error('no custom limiter expected');
    },
  } as unknown as ModuleRef;
  return new WorkspaceWriteRateLimitGuard(limiter, clock, reflector, moduleRef);
}

describe('WorkspaceWriteRateLimitGuard', () => {
  it('allows 30 requests and rejects the 31st with 429 and retryAfterSeconds', () => {
    const limiter = new InMemorySlidingWindowLimiter({
      limit: 30,
      windowMs: 600_000,
    });
    const clock = new FakeClock(new Date('2026-10-08T10:00:00.000Z'));
    const guard = defaultGuard(limiter, clock);

    function makeCtx(userId: string): ExecutionContext {
      return {
        getHandler: () => () => {},
        switchToHttp: () => ({
          getRequest: () => ({
            auth: { userId },
            requestId: 'test-req',
          }),
        }),
      } as unknown as ExecutionContext;
    }

    for (let i = 0; i < 30; i++) {
      expect(guard.canActivate(makeCtx('user-1'))).toBe(true);
    }

    // 31st request
    expect(() => guard.canActivate(makeCtx('user-1'))).toThrowError(
      expect.objectContaining({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: 'TOO_MANY_ATTEMPTS',
      }),
    );
  });

  it('counts rate limit by user, independent of workspace', () => {
    const limiter = new InMemorySlidingWindowLimiter({
      limit: 2,
      windowMs: 600_000,
    });
    const clock = new FakeClock();
    const guard = defaultGuard(limiter, clock);

    function makeCtx(userId: string, slug: string): ExecutionContext {
      return {
        getHandler: () => () => {},
        switchToHttp: () => ({
          getRequest: () => ({
            auth: { userId },
            params: { slug },
          }),
        }),
      } as unknown as ExecutionContext;
    }

    // user-1 hits ws-a and ws-b
    expect(guard.canActivate(makeCtx('user-1', 'ws-a'))).toBe(true);
    expect(guard.canActivate(makeCtx('user-1', 'ws-b'))).toBe(true);
    expect(() => guard.canActivate(makeCtx('user-1', 'ws-c'))).toThrow();

    // user-2 is unaffected
    expect(guard.canActivate(makeCtx('user-2', 'ws-a'))).toBe(true);
  });

  it('logs bucket=workspace_write by default when rejecting', () => {
    const limiter = new InMemorySlidingWindowLimiter({
      limit: 1,
      windowMs: 600_000,
    });
    const clock = new FakeClock();
    const guard = defaultGuard(limiter, clock);
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const ctx = {
      getHandler: () => () => {},
      switchToHttp: () => ({
        getRequest: () => ({
          auth: { userId: 'user-default' },
          requestId: 'req-def',
        }),
      }),
    } as unknown as ExecutionContext;

    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow();
    expect(warnSpy).toHaveBeenCalledWith(
      'workspace.write.rate_limited userId=user-default bucket=workspace_write requestId=req-def',
    );
    warnSpy.mockRestore();
  });

  it('selects custom limiter, bucket and message when handler has WriteLimit metadata', () => {
    const defaultLimiter = new InMemorySlidingWindowLimiter({
      limit: 10,
      windowMs: 600_000,
    });
    const customLimiter = new InMemorySlidingWindowLimiter({
      limit: 1,
      windowMs: 600_000,
    });
    const clock = new FakeClock();
    const CUSTOM_TOKEN = Symbol('CUSTOM_LIMITER');
    const writeLimit: WriteLimit = {
      limiterToken: CUSTOM_TOKEN,
      bucket: 'custom_bucket',
      message: { key: 'errors:tooManyWorkspaceWrites' },
    };

    const handler = () => {};
    const reflector = {
      get: vi.fn((key: string, target: unknown) => {
        if (key === WRITE_LIMIT_KEY && target === handler) {
          return writeLimit;
        }
        return undefined;
      }),
    } as unknown as Reflector;

    const getLimiter = vi.fn((token: unknown) => {
      if (token === CUSTOM_TOKEN) {
        return customLimiter;
      }
      throw new Error('Unknown token');
    });
    const moduleRef = {
      get: getLimiter,
    } as unknown as ModuleRef;

    const guard = new WorkspaceWriteRateLimitGuard(
      defaultLimiter,
      clock,
      reflector,
      moduleRef,
    );
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const defaultHitSpy = vi.spyOn(defaultLimiter, 'hit');
    const customHitSpy = vi.spyOn(customLimiter, 'hit');

    const ctx = {
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({
          auth: { userId: 'user-custom' },
          requestId: 'req-cust',
        }),
      }),
    } as unknown as ExecutionContext;

    // First request passes custom limiter
    expect(guard.canActivate(ctx)).toBe(true);
    expect(getLimiter).toHaveBeenCalledWith(CUSTOM_TOKEN, { strict: false });
    expect(customHitSpy).toHaveBeenCalledTimes(1);
    expect(defaultHitSpy).not.toHaveBeenCalled();

    // Second request rejected by custom limiter with custom message and bucket
    expect(() => guard.canActivate(ctx)).toThrowError(
      expect.objectContaining({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: 'TOO_MANY_ATTEMPTS',
        messageRef: { key: 'errors:tooManyWorkspaceWrites' },
      }),
    );
    expect(customHitSpy).toHaveBeenCalledTimes(2);
    expect(defaultHitSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'workspace.write.rate_limited userId=user-custom bucket=custom_bucket requestId=req-cust',
    );
    warnSpy.mockRestore();
  });

  it('logs custom logEvent when configured on writeLimit', () => {
    const limiter = new InMemorySlidingWindowLimiter({
      limit: 1,
      windowMs: 600_000,
    });
    const clock = new FakeClock();
    const CUSTOM_TOKEN = Symbol('CUSTOM');
    const writeLimit: WriteLimit = {
      limiterToken: CUSTOM_TOKEN,
      bucket: 'state_write',
      message: { key: 'errors:tooManyWorkspaceWrites' },
      logEvent: 'state.write.rate_limited',
    };
    const handler = () => {};
    const reflector = {
      get: (k: string, t: unknown) =>
        k === WRITE_LIMIT_KEY && t === handler ? writeLimit : undefined,
    } as unknown as Reflector;
    const moduleRef = { get: () => limiter } as unknown as ModuleRef;
    const guard = new WorkspaceWriteRateLimitGuard(
      limiter,
      clock,
      reflector,
      moduleRef,
    );
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const ctx = {
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({
          auth: { userId: 'u1' },
          requestId: 'req1',
        }),
      }),
    } as unknown as ExecutionContext;

    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow();
    expect(warnSpy).toHaveBeenCalledWith(
      'state.write.rate_limited userId=u1 bucket=state_write requestId=req1',
    );
    warnSpy.mockRestore();
  });

  it('logs only once per window when logOncePerWindow is true', () => {
    const limiter = new InMemorySlidingWindowLimiter({
      limit: 1,
      windowMs: 600_000,
    });
    const clock = new FakeClock();
    const CUSTOM_TOKEN = Symbol('CUSTOM');
    const writeLimit: WriteLimit = {
      limiterToken: CUSTOM_TOKEN,
      bucket: 'state_write',
      message: { key: 'errors:tooManyWorkspaceWrites' },
      logEvent: 'state.write.rate_limited',
      logOncePerWindow: true,
    };
    const handler = () => {};
    const reflector = {
      get: (k: string, t: unknown) =>
        k === WRITE_LIMIT_KEY && t === handler ? writeLimit : undefined,
    } as unknown as Reflector;
    const moduleRef = { get: () => limiter } as unknown as ModuleRef;
    const guard = new WorkspaceWriteRateLimitGuard(
      limiter,
      clock,
      reflector,
      moduleRef,
    );
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const ctx = {
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({
          auth: { userId: 'u1' },
          requestId: 'req1',
        }),
      }),
    } as unknown as ExecutionContext;

    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow(); // 1st blocked hit -> logs
    expect(() => guard.canActivate(ctx)).toThrow(); // 2nd blocked hit -> does not log again
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it('TC11: keys agent PAT requests by pat:<patId> so an exhausted PAT leaves the sponsor cookie bucket and sibling PAT untouched', () => {
    const limiter = new InMemorySlidingWindowLimiter({
      limit: 2,
      windowMs: 600_000,
    });
    const clock = new FakeClock();
    const guard = defaultGuard(limiter, clock);
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const humanAuth = {
      actorKind: 'human',
      userId: 'owner-1',
      ownerUserId: null,
      patId: null,
      isResetOnly: false,
      isInstanceAdmin: false,
    };
    const pat1Auth = {
      actorKind: 'agent',
      userId: 'agent-1',
      ownerUserId: 'owner-1',
      patId: 'pat-1',
      isResetOnly: false,
      isInstanceAdmin: false,
    };
    const pat2Auth = { ...pat1Auth, patId: 'pat-2' };

    function makeCtx(
      auth: typeof humanAuth | typeof pat1Auth,
    ): ExecutionContext {
      return {
        getHandler: () => () => {},
        switchToHttp: () => ({
          getRequest: () => ({ auth, requestId: 'test-req' }),
        }),
      } as unknown as ExecutionContext;
    }

    try {
      expect(guard.canActivate(makeCtx(pat1Auth))).toBe(true);
      expect(guard.canActivate(makeCtx(pat1Auth))).toBe(true);
      expect(() => guard.canActivate(makeCtx(pat1Auth))).toThrowError(
        expect.objectContaining({
          status: HttpStatus.TOO_MANY_REQUESTS,
          code: 'TOO_MANY_ATTEMPTS',
        }),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        'workspace.write.rate_limited userId=owner-1 agentUserId=agent-1 patId=pat-1 bucket=workspace_write requestId=test-req',
      );

      // Neither the sponsoring employee's cookie bucket nor a sibling PAT
      // bucket has consumed any of pat-1's hits.
      expect(guard.canActivate(makeCtx(humanAuth))).toBe(true);
      expect(guard.canActivate(makeCtx(humanAuth))).toBe(true);
      expect(guard.canActivate(makeCtx(pat2Auth))).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fails with the bucket named when a writeLimit has no limiter provider', () => {
    const limiter = new InMemorySlidingWindowLimiter({
      limit: 1,
      windowMs: 600_000,
    });
    const writeLimit: WriteLimit = {
      limiterToken: Symbol('MISSING'),
      bucket: 'missing_bucket',
      message: { key: 'errors:tooManyWorkspaceWrites' },
    };
    const reflector = { get: () => writeLimit } as unknown as Reflector;
    const moduleRef = {
      get: () => {
        throw new Error('Nest could not find MISSING element');
      },
    } as unknown as ModuleRef;
    const guard = new WorkspaceWriteRateLimitGuard(
      limiter,
      new FakeClock(),
      reflector,
      moduleRef,
    );
    const ctx = {
      getHandler: () => () => {},
      switchToHttp: () => ({
        getRequest: () => ({ auth: { userId: 'u1' } }),
      }),
    } as unknown as ExecutionContext;

    expect(() => guard.canActivate(ctx)).toThrowError(
      'No limiter provided for writeLimit bucket=missing_bucket',
    );
  });
});
