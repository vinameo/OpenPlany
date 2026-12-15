/**
 * Shared PAT shield literals (change `dual-auth-guard-and-redis-pat-shield`):
 * Redis auth-cache TTL, per-PAT request quota, heartbeat throttle and
 * error-loop circuit-breaker thresholds. The API reads these constants and
 * the web uses the same heartbeat/loop-alert DTO shapes.
 */

/** Redis `pat:auth:<tokenHash>` cache TTL in seconds. */
export const PAT_AUTH_CACHE_TTL_SECONDS = 300;
/** Sliding-window request quota per PAT within one minute. */
export const PAT_RATE_LIMIT_PER_MINUTE = 120;
/** Minimum interval between PostgreSQL `last_used_at` / `last_active` flushes. */
export const PAT_HEARTBEAT_FLUSH_SECONDS = 60;
/** An agent is shown as live (*Connected*) when seen within this window. */
export const PAT_ACTIVE_RECENT_SECONDS = 120;
/** Identical `400`/`409`/`422` errors within the window before the breaker trips. */
export const PAT_LOOP_ERROR_THRESHOLD = 5;
/** Error-loop counting window in seconds. */
export const PAT_LOOP_WINDOW_SECONDS = 15;
/** Circuit-breaker cooldown in seconds once tripped. */
export const PAT_LOOP_COOLDOWN_SECONDS = 60;

/** Error codes emitted by the Cookie/Bearer firewall, rate limiter and breaker. */
export const PAT_SHIELD_ERROR_CODES = {
  AGENT_TOKEN_NOT_ALLOWED: "AGENT_TOKEN_NOT_ALLOWED",
  PAT_RATE_LIMITED: "PAT_RATE_LIMITED",
  AGENT_LOOP_DETECTED: "AGENT_LOOP_DETECTED",
} as const;

export type PatShieldErrorCode =
  (typeof PAT_SHIELD_ERROR_CODES)[keyof typeof PAT_SHIELD_ERROR_CODES];

/** Active or recent error-loop trip for one failing PAT. */
export interface PatLoopAlert {
  patId: string;
  tokenPrefix: string;
  errorCode: string;
  route: string;
  trippedAt: string;
}

/** Telemetry fields shared by personal, project and admin AI agent DTOs. */
export interface AgentActivityTelemetry {
  /** Latest activity timestamp (Redis `pat:seen` merged with DB `last_active`), or null if never seen. */
  lastSeenAt: string | null;
  /** Recent circuit-breaker trip, or null when no key is looping. */
  loopAlert: PatLoopAlert | null;
}
