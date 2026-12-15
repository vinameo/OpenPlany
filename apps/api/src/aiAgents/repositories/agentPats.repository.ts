import type { AgentPatItemResponse } from '@repo/contracts';

/** Everything `POST /users/me/ai-agents/:agentId/tokens` can end with. */
export type IssueOwnedAgentPatOutcome =
  | {
      kind: 'created';
      pat: {
        id: string;
        name: string;
        tokenPrefix: string;
        expiresAt: Date;
        createdAt: Date;
      };
    }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'confirmation_stale' }
  | { kind: 'agent_not_found' }
  | { kind: 'agent_inactive' }
  | { kind: 'active_limit_reached' };

/** Everything `GET /users/me/ai-agents/:agentId/tokens` can end with. */
export type ListOwnedAgentPatsOutcome =
  | { kind: 'ok'; items: AgentPatItemResponse[] }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'agent_not_found' };

/** Everything `POST .../tokens/:tokenId/revoke` can end with. */
export type RevokeOwnedAgentPatOutcome =
  | { kind: 'ok'; pat: AgentPatItemResponse }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'agent_not_found' }
  | { kind: 'pat_not_found' };

export abstract class AgentPatsRepository {
  /**
   * Mints one PAT row for an owned active child AI agent, inside a
   * transaction that locks the owner and agent `users` rows
   * (`for_no_key_update`) before counting active tokens (L11, L15). The
   * `verifiedPasswordHash` comes from the step-up confirmation that ran
   * outside the lock: a password changed concurrently makes the write stale.
   */
  abstract issueOwnedAgentPat(params: {
    ownerUserId: string;
    agentId: string;
    name: string;
    tokenPrefix: string;
    tokenHash: string;
    verifiedPasswordHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<IssueOwnedAgentPatOutcome>;

  /**
   * Lists every PAT row of one owned agent — active, expiring, expired, and
   * revoked alike (the web panel collapses the archived ones), newest first
   * and bounded. `rawToken` and `tokenHash` never leave the repository (Q1).
   * Works for paused agents too: an admin hold pauses `is_active` without
   * touching the keys (design.md Clarifications, from `0005`).
   */
  abstract listOwnedAgentPats(params: {
    ownerUserId: string;
    agentId: string;
    now: Date;
  }): Promise<ListOwnedAgentPatsOutcome>;

  /**
   * Soft-revokes one PAT of one owned agent without `currentPassword`: the
   * first call stamps `revokedAt`/`revokedById`/`revokeReason =
   * 'owner_revoked'` on the locked row, and repeated calls return the stored
   * row untouched so the first attribution survives (idempotent `200 OK`).
   * The row is never deleted (S3, S5).
   */
  abstract revokeOwnedAgentPat(params: {
    ownerUserId: string;
    agentId: string;
    tokenId: string;
    now: Date;
  }): Promise<RevokeOwnedAgentPatOutcome>;
}
