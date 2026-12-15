import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { getAllowedOrigins } from '../../common/allowedOrigins.js';
import { ApiException } from '../../common/apiException.js';
import { ALLOW_AGENT_PAT_KEY } from '../allowAgentPat.decorator.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence alongside SameSite=Lax: every state-changing request,
 * sign-in included (login CSRF), must come from an allowed Origin.
 *
 * A Bearer PAT request is exempt only on routes opted into `@AllowAgentPat()`;
 * `/auth/*`, `/admin/*`, `/users/me/*` and every other route keep 100%
 * Origin enforcement even when an `Authorization` header is attached.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowed: Set<string>;

  constructor(
    config: ConfigService,
    private readonly reflector: Reflector,
  ) {
    this.allowed = new Set(getAllowedOrigins(config));
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method)) return true;

    if (request.header('Authorization') !== undefined) {
      const allowsAgentPat =
        this.reflector.getAllAndOverride<boolean>(ALLOW_AGENT_PAT_KEY, [
          context.getHandler(),
          context.getClass(),
        ]) === true;
      if (allowsAgentPat) return true;
    }

    const origin = request.header('Origin');
    if (origin !== undefined && this.allowed.has(origin)) return true;

    throw new ApiException(HttpStatus.FORBIDDEN, 'ORIGIN_NOT_ALLOWED', {
      key: 'errors:originNotAllowed',
    });
  }
}
