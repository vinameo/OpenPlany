import { HttpStatus } from '@nestjs/common';
import type { PasswordConfirmationOptions } from '../auth/passwordConfirmation.js';

/**
 * Step-up Re-authentication for PAT minting (`PAT_ISSUE_REAUTH_CONFIRMATION`,
 * design.md §3): its own failure limit, never shared with
 * `MY_PASSWORD_CONFIRMATION` on `PUT /users/me/password` or
 * `AdminUsersService` (RQ INV-03, A2).
 */
export const PAT_ISSUE_REAUTH_CONFIRMATION_OPTIONS: PasswordConfirmationOptions =
  {
    failureLimit: { limit: 5, windowMs: 15 * 60 * 1000 },
    incorrect: {
      status: HttpStatus.BAD_REQUEST,
      code: 'CURRENT_PASSWORD_INCORRECT',
      message: { key: 'agentPat:errors.currentPasswordIncorrect' },
      field: 'currentPassword',
    },
    blocked: {
      code: 'TOO_MANY_PASSWORD_ATTEMPTS',
      messageKey: 'agentPat:errors.tooManyPasswordAttempts',
    },
    log: {
      incorrect: ({ userId, requestId }) =>
        `users.me.ai_agents.tokens.confirmation_incorrect userId=${userId} requestId=${requestId}`,
      blocked: ({ userId, requestId }) =>
        `users.me.ai_agents.tokens.confirmation_rate_limited limiter=failures userId=${userId} requestId=${requestId}`,
    },
  };
