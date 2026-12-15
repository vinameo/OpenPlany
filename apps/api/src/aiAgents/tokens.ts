import type { WriteLimit } from '../common/writeLimit.js';

export const MY_AI_AGENTS_WRITE_LIMITER = Symbol('MY_AI_AGENTS_WRITE_LIMITER');

export const MY_AI_AGENTS_WRITE_LIMIT = {
  limit: 30,
  windowMs: 60_000,
} as const;

export const PROJECT_AI_AGENT_WRITE_LIMITER = Symbol(
  'PROJECT_AI_AGENT_WRITE_LIMITER',
);

export const PROJECT_AI_AGENT_WRITE_LIMIT_WINDOW = {
  limit: 30,
  windowMs: 60_000,
} as const;

export const PROJECT_AI_AGENT_WRITE_LIMIT: WriteLimit = {
  limiterToken: PROJECT_AI_AGENT_WRITE_LIMITER,
  bucket: 'project_ai_agent_write',
  message: { key: 'aiAgent:errors.tooManyWrites' },
  logEvent: 'project.ai_agents.write.rate_limited',
  logOncePerWindow: true,
};

/** PAT minting requests per user (PatIssueRateLimitGuard bucket of its own). */
export const PAT_ISSUE_WRITE_LIMITER = Symbol('PAT_ISSUE_WRITE_LIMITER');
export const PAT_ISSUE_WRITE_LIMIT = {
  limit: 30,
  windowMs: 60_000,
} as const;

/** Step-up Re-authentication used only by PAT minting (isolated, A2). */
export const PAT_ISSUE_REAUTH_CONFIRMATION = Symbol(
  'PAT_ISSUE_REAUTH_CONFIRMATION',
);
