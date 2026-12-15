import type { AdminAgentPatItemResponse } from '@repo/contracts';

export type RevokeAdminAgentPatOutcome =
  | { kind: 'ok'; pat: AdminAgentPatItemResponse }
  | { kind: 'actor_forbidden' }
  | { kind: 'pat_not_found' };

export abstract class AdminAiAgentPatsRepository {
  /**
   * Leaked-key lookup by `op_pat_` prefix (design.md §3): `15`-char queries
   * use exact `tokenPrefix` equality; `10..14`-char queries use a
   * wildcard-escaped LIKE prefix match, bounded to `PAT_ADMIN_SEARCH_LIMIT`
   * rows. The caller validates the prefix shape first.
   */
  abstract searchByPrefix(prefix: string): Promise<AdminAgentPatItemResponse[]>;

  /**
   * Emergency soft-revocation: the first call stamps `revokeReason =
   * 'admin_emergency'`; repeated calls keep returning the stored row
   * (idempotent, first attribution preserved). The actor's instance-admin
   * role is re-checked on a locked row — the HTTP guard's read may be
   * stale (decide on locked rows).
   */
  abstract revokeByAdmin(params: {
    actorId: string;
    tokenId: string;
    now: Date;
  }): Promise<RevokeAdminAgentPatOutcome>;
}
