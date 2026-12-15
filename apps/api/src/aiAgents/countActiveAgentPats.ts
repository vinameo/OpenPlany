import {
  In,
  IsNull,
  MoreThan,
  type EntityManager,
  type FindOptionsWhere,
} from 'typeorm';
import { PersonalAccessToken } from './entities/personalAccessToken.entity.js';

export interface CountActiveAgentPatsOptions {
  agentIds: readonly string[];
  now: Date;
}

/**
 * Counts each agent's active connection keys (`revoked_at IS NULL AND
 * expires_at > now()`) — the same "active" the minting cap counts, so the
 * `activeTokenCount` on `GET /users/me/ai-agents` can never disagree with
 * the 2-key rotation rule (design.md §3).
 */
export async function countActiveAgentPats(
  manager: EntityManager,
  options: CountActiveAgentPatsOptions,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (options.agentIds.length === 0) return counts;

  const where: FindOptionsWhere<PersonalAccessToken> = {
    agentUserId: In([...options.agentIds]),
    revokedAt: IsNull(),
    expiresAt: MoreThan(options.now),
  };

  const activePats = await manager.find(PersonalAccessToken, {
    where,
    select: { id: true, agentUserId: true },
  });

  for (const pat of activePats) {
    counts.set(pat.agentUserId, (counts.get(pat.agentUserId) ?? 0) + 1);
  }
  return counts;
}
