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
}
