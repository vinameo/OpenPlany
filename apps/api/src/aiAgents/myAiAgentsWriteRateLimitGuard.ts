import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../auth/clock.js';
import { createActorRateLimitGuard } from '../common/actorRateLimitGuard.js';
import { SlidingWindowLimiter } from '../common/slidingWindowLimiter.js';
import { MY_AI_AGENTS_WRITE_LIMITER } from './tokens.js';

@Injectable()
export class MyAiAgentsWriteRateLimitGuard extends createActorRateLimitGuard({
  limiterToken: MY_AI_AGENTS_WRITE_LIMITER,
  messageKey: 'aiAgent:errors.tooManyWrites',
  code: 'TOO_MANY_ATTEMPTS',
  formatLog: ({ userId, requestId }) =>
    `users.me.ai_agents.rate_limited userId=${userId} requestId=${requestId}`,
}) {
  constructor(
    @Inject(MY_AI_AGENTS_WRITE_LIMITER) limiter: SlidingWindowLimiter,
    clock: Clock,
  ) {
    super(limiter, clock);
  }
}
