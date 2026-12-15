import type { CachedPatAuth } from '../patRedisShield.service.js';

export interface PatHeartbeatRecord {
  patId: string;
  agentUserId: string;
  at: Date;
  ip: string | null;
}

export abstract class PatAuthRepository {
  /**
   * Live PostgreSQL verification for a SHA-256 token hash: unrevoked,
   * unexpired, active agent and active human owner.
   */
  abstract findVerifiablePatByHash(
    tokenHash: string,
    now: Date,
  ): Promise<CachedPatAuth | null>;

  /**
   * Writes the throttled heartbeat: `personal_access_tokens.last_used_at` /
   * `last_used_ip` and the child agent's `users.last_active`, scoped by
   * primary key only (never touches sibling PAT or user rows, `S3`).
   */
  abstract recordHeartbeat(record: PatHeartbeatRecord): Promise<void>;
}
