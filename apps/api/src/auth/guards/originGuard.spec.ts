import { type ExecutionContext, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { ApiException } from '../../common/apiException.js';
import { AllowAgentPat } from '../allowAgentPat.decorator.js';
import { OriginGuard } from './originGuard.js';

const ORIGIN = 'http://localhost:5173';

class HumanOnlyController {
  handler(): void {}
}

class AgentAllowedController {
  @AllowAgentPat()
  handler(): void {}
}

function setup() {
  const config = new ConfigService({ CORS_ORIGIN: ORIGIN });
  return new OriginGuard(config, new Reflector());
}

function contextFor(
  controller: new () => object,
  method: string,
  headers: Record<string, string>,
): ExecutionContext {
  const normalized = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  const request = {
    method,
    header: (name: string) => normalized.get(name.toLowerCase()),
  } as unknown as Request;
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => controller.prototype.handler,
    getClass: () => controller,
  } as unknown as ExecutionContext;
}

describe('OriginGuard', () => {
  it('allows safe methods without an Origin header', () => {
    const guard = setup();
    expect(guard.canActivate(contextFor(HumanOnlyController, 'GET', {}))).toBe(
      true,
    );
  });

  it('TC08: rejects a headerless state-changing request without Origin with 403 ORIGIN_NOT_ALLOWED', () => {
    const guard = setup();
    const error = (() => {
      try {
        guard.canActivate(contextFor(HumanOnlyController, 'POST', {}));
        return null;
      } catch (caught: unknown) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ApiException);
    expect((error as ApiException).getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect((error as ApiException).code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('allows a state-changing request carrying an allowed Origin', () => {
    const guard = setup();
    expect(
      guard.canActivate(
        contextFor(HumanOnlyController, 'POST', { Origin: ORIGIN }),
      ),
    ).toBe(true);
  });

  it('exempts Origin only when Authorization is present AND @AllowAgentPat() is set', () => {
    const guard = setup();
    expect(
      guard.canActivate(
        contextFor(AgentAllowedController, 'POST', {
          Authorization: 'Bearer op_pat_example',
        }),
      ),
    ).toBe(true);
  });

  it('TC08: keeps Origin enforcement on non-@AllowAgentPat() routes even with Authorization attached', () => {
    const guard = setup();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const error = (() => {
        try {
          guard.canActivate(
            contextFor(HumanOnlyController, method, {
              Authorization: 'Bearer op_pat_example',
            }),
          );
          return null;
        } catch (caught: unknown) {
          return caught;
        }
      })();
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).getStatus()).toBe(HttpStatus.FORBIDDEN);
      expect((error as ApiException).code).toBe('ORIGIN_NOT_ALLOWED');
    }
  });

  it('keeps Origin enforcement for cookie requests on @AllowAgentPat() routes without Authorization', () => {
    const guard = setup();
    const error = (() => {
      try {
        guard.canActivate(contextFor(AgentAllowedController, 'POST', {}));
        return null;
      } catch (caught: unknown) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ApiException);
    expect((error as ApiException).code).toBe('ORIGIN_NOT_ALLOWED');
  });
});
