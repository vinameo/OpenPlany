import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PAT_RAW_PATTERN } from '@repo/contracts';
import type { Request, Response } from 'express';
import {
  agentLoopDetectedError,
  PatAuthService,
  patRateLimitedError,
} from '../../aiAgents/patAuth.service.js';
import { ApiException } from '../../common/apiException.js';
import { AuthService } from '../auth.service.js';
import { ALLOW_AGENT_PAT_KEY } from '../allowAgentPat.decorator.js';
import { ALLOW_RESET_ONLY_KEY } from '../currentUser.decorator.js';
import { clientIp } from '../requestContext.js';
import { SessionCookie } from '../sessionCookie.js';

const BEARER_PREFIX = 'Bearer ';

/**
 * Authenticates every guarded route. Branch separation is strict
 * (`design.md` §2): when `Authorization` is present the request runs 100% on
 * the Bearer PAT path (never reading or writing cookies); otherwise it uses
 * the opaque session cookie and its reset-only rules.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly authService: AuthService,
    private readonly sessionCookie: SessionCookie,
    private readonly reflector: Reflector,
    private readonly patAuthService: PatAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const authHeader = request.header('Authorization');
    if (authHeader !== undefined) {
      return this.authenticateBearer(context, request, authHeader);
    }

    return this.authenticateCookie(context, request, response);
  }

  private async authenticateBearer(
    context: ExecutionContext,
    request: Request,
    authHeader: string,
  ): Promise<boolean> {
    const rawToken = parseRawPat(authHeader);
    if (rawToken === null) {
      throw unauthenticated();
    }

    const allowsAgentPat =
      this.reflector.getAllAndOverride<boolean>(ALLOW_AGENT_PAT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true;
    if (!allowsAgentPat) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'AGENT_TOKEN_NOT_ALLOWED', {
        key: 'agentPat:errors.agentTokenNotAllowed',
      });
    }

    const outcome = await this.patAuthService.authenticate(rawToken, {
      ip: clientIp(request),
      requestId: request.requestId,
    });
    if (outcome.kind === 'invalid') {
      throw unauthenticated();
    }
    if (outcome.kind === 'loop_tripped') {
      throw agentLoopDetectedError(outcome.retryAfterSeconds);
    }
    if (outcome.kind === 'rate_limited') {
      throw patRateLimitedError(outcome.retryAfterSeconds);
    }

    request.auth = {
      actorKind: 'agent',
      userId: outcome.auth.agentUserId,
      ownerUserId: outcome.auth.ownerUserId,
      patId: outcome.auth.patId,
      isResetOnly: false,
      isInstanceAdmin: false,
    };
    return true;
  }

  private async authenticateCookie(
    context: ExecutionContext,
    request: Request,
    response: Response,
  ): Promise<boolean> {
    const token = this.sessionCookie.read(request);
    const result =
      token === null ? null : await this.authService.getSession(token);
    if (result === null || result.status !== 'active') {
      if (token !== null && result?.status !== 'revoked') {
        this.sessionCookie.clear(response);
      }
      throw unauthenticated();
    }
    if (token !== null && result.renewedMaxAgeMs !== null) {
      this.sessionCookie.set(response, token, result.renewedMaxAgeMs);
    }

    const isResetOnly = result.body.requiresPasswordReset;
    const allowsResetOnly = this.reflector.getAllAndOverride<boolean>(
      ALLOW_RESET_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isResetOnly && allowsResetOnly !== true) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'PASSWORD_RESET_REQUIRED', {
        key: 'errors:passwordResetRequired',
      });
    }

    request.auth = {
      actorKind: 'human',
      userId: result.body.user.id,
      ownerUserId: null,
      patId: null,
      isResetOnly,
      isInstanceAdmin: result.body.user.isInstanceAdmin,
    };
    return true;
  }
}

function parseRawPat(authHeader: string): string | null {
  if (!authHeader.startsWith(BEARER_PREFIX)) return null;
  const token = authHeader.slice(BEARER_PREFIX.length);
  return PAT_RAW_PATTERN.test(token) ? token : null;
}

function unauthenticated(): ApiException {
  return new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
    key: 'errors:http.unauthenticated',
  });
}
