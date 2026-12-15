import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { PAT_RAW_PATTERN } from '@repo/contracts';
import { Clock } from '../auth/clock.js';
import { ApiException } from '../common/apiException.js';
import { redisErrorCode } from '../redis/redis.module.js';
import {
  type CachedPatAuth,
  PatRedisShieldService,
} from './patRedisShield.service.js';
import { PatAuthRepository } from './repositories/patAuth.repository.js';

export type PatAuthenticationOutcome =
  | { kind: 'ok'; tokenHash: string; auth: CachedPatAuth }
  | { kind: 'invalid' }
  | { kind: 'rate_limited'; retryAfterSeconds: number }
  | { kind: 'loop_tripped'; retryAfterSeconds: number };

export interface PatAuthenticateOptions {
  ip?: string | null;
  requestId?: string;
}

/** `429 PAT_RATE_LIMITED` + `Retry-After` for a throttled PAT request. */
export function patRateLimitedError(retryAfterSeconds: number): ApiException {
  return new ApiException(
    HttpStatus.TOO_MANY_REQUESTS,
    'PAT_RATE_LIMITED',
    {
      key: 'agentPat:errors.patRateLimited',
      params: { seconds: retryAfterSeconds },
    },
    { retryAfterSeconds },
  );
}

/** `429 AGENT_LOOP_DETECTED` + `Retry-After` while the PAT breaker is tripped. */
export function agentLoopDetectedError(
  retryAfterSeconds: number,
): ApiException {
  return new ApiException(
    HttpStatus.TOO_MANY_REQUESTS,
    'AGENT_LOOP_DETECTED',
    {
      key: 'agentPat:errors.agentLoopDetected',
      params: { seconds: retryAfterSeconds },
    },
    { retryAfterSeconds },
  );
}

/**
 * Verifies a raw `op_pat_` bearer token through the Redis auth cache with a
 * fail-safe PostgreSQL fallback, then applies the atomic per-PAT rate limit
 * and `60s`-throttled heartbeat flush (`design.md` §1).
 */
@Injectable()
export class PatAuthService {
  private readonly logger = new Logger(PatAuthService.name);

  constructor(
    private readonly shield: PatRedisShieldService,
    private readonly repository: PatAuthRepository,
    private readonly clock: Clock,
  ) {}

  async authenticate(
    rawToken: string,
    options: PatAuthenticateOptions = {},
  ): Promise<PatAuthenticationOutcome> {
    const requestId = options.requestId ?? '';
    if (!PAT_RAW_PATTERN.test(rawToken)) {
      return { kind: 'invalid' };
    }
    const tokenHash = createHash('sha256')
      .update(rawToken, 'utf8')
      .digest('hex');
    const now = this.clock.now();

    let auth: CachedPatAuth | null = null;
    try {
      auth = await this.shield.getCachedAuth(tokenHash);
    } catch (error) {
      this.logRedisFallback('auth_cache_get', requestId, error);
    }

    if (auth !== null && auth.expiresAtMs <= now.getTime()) {
      await this.shield
        .evictPat({
          patId: auth.patId,
          tokenHash,
          agentUserId: auth.agentUserId,
          ownerUserId: auth.ownerUserId,
        })
        .catch((error: unknown) => {
          this.logRedisFallback('auth_cache_evict_expired', requestId, error);
        });
      auth = null;
    }

    if (auth !== null && this.shield.hasPendingEvictions()) {
      // A failed eviction may have left this entry stale in Redis; verify
      // against PostgreSQL instead of trusting the cache hit.
      auth = null;
    }

    if (auth === null) {
      // Capture the eviction epoch BEFORE the PostgreSQL read: any eviction
      // that commits while this verification is in flight bumps the epoch,
      // so the conditional cache write below is rejected (no resurrection).
      let expectedEpoch: string | null = null;
      try {
        expectedEpoch = await this.shield.getEvictionEpoch();
      } catch (error) {
        this.logRedisFallback('auth_epoch_get', requestId, error);
      }
      const verified = await this.repository.findVerifiablePatByHash(
        tokenHash,
        now,
      );
      if (verified === null) {
        return { kind: 'invalid' };
      }
      auth = verified;
      if (expectedEpoch !== null && !this.shield.hasPendingEvictions()) {
        try {
          await this.shield.cachePatAuth({
            tokenHash,
            auth,
            expectedEpoch,
          });
        } catch (error) {
          this.logRedisFallback('auth_cache_set', requestId, error);
        }
      }
    }

    try {
      const cooldown = await this.shield.getLoopCooldownSeconds(auth.patId);
      if (cooldown !== null) {
        return { kind: 'loop_tripped', retryAfterSeconds: cooldown };
      }
    } catch (error) {
      this.logRedisFallback('loop_trip', requestId, error);
    }

    try {
      const limit = await this.shield.consumeRateLimit(auth.patId, now);
      if (!limit.allowed) {
        return {
          kind: 'rate_limited',
          retryAfterSeconds: limit.retryAfterSeconds,
        };
      }
    } catch (error) {
      this.logRedisFallback('rate_limit', requestId, error);
    }

    try {
      const shouldFlush = await this.shield.recordHeartbeat(auth.patId, now);
      if (shouldFlush) {
        try {
          await this.repository.recordHeartbeat({
            patId: auth.patId,
            agentUserId: auth.agentUserId,
            at: now,
            ip: options.ip ?? null,
          });
        } catch (error) {
          this.logger.warn(
            `pat_shield.heartbeat_db_failed patId=${auth.patId} requestId=${requestId} code=${redisErrorCode(error)}`,
          );
        }
      }
    } catch (error) {
      this.logRedisFallback('heartbeat', requestId, error);
    }

    return { kind: 'ok', tokenHash, auth };
  }

  private logRedisFallback(
    operation: string,
    requestId: string,
    error: unknown,
  ): void {
    this.logger.warn(
      `pat_shield.redis_fallback operation=${operation} requestId=${requestId} code=${redisErrorCode(error)}`,
    );
  }
}
