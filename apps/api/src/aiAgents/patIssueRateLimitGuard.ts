import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../auth/clock.js';
import { createActorRateLimitGuard } from '../common/actorRateLimitGuard.js';
import { SlidingWindowLimiter } from '../common/slidingWindowLimiter.js';
import { PAT_ISSUE_WRITE_LIMITER } from './tokens.js';

/**
 * Bounds `POST /users/me/ai-agents/:agentId/tokens` per user with a bucket of
 * its own, so minting neither consumes nor is consumed by the general
 * MyAiAgentsWriteRateLimitGuard budget (T02).
 */
@Injectable()
export class PatIssueRateLimitGuard extends createActorRateLimitGuard({
  limiterToken: PAT_ISSUE_WRITE_LIMITER,
  messageKey: 'aiAgent:errors.tooManyWrites',
  code: 'TOO_MANY_ATTEMPTS',
  formatLog: ({ userId, requestId }) =>
    `users.me.ai_agents.tokens.rate_limited userId=${userId} requestId=${requestId}`,
}) {
  constructor(
    @Inject(PAT_ISSUE_WRITE_LIMITER) limiter: SlidingWindowLimiter,
    clock: Clock,
  ) {
    super(limiter, clock);
  }
}
