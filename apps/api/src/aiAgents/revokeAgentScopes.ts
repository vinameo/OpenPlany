import {
  In,
  IsNull,
  Not,
  type EntityManager,
  type FindOptionsWhere,
} from 'typeorm';
import { AgentProjectScope } from './entities/agentProjectScope.entity.js';
import type { PatRedisShieldService } from './patRedisShield.service.js';

export interface RevokeAgentScopesOptions {
  ownerUserId: string;
  workspaceId?: string;
  projectIds?: readonly string[];
  now: Date;
  patShield?: PatRedisShieldService;
}

/**
 * Membership-cascade hygiene for `agent_project_scopes` rows of an owner,
 * inside the caller's existing transaction (Former project member & offboarding):
 *
 * - unblocked rows are hard-deleted;
 * - blocked rows are RETAINED as disabled (`is_enabled = false`) with their
 *   block intact (`blocked_at`, `blocked_by_id`, `scoped_role` untouched), so
 *   a Project Admin block survives workspace demotions, role removals and
 *   former-member re-additions (Change 0005).
 */
export async function revokeAgentScopesForOwner(
  manager: EntityManager,
  options: RevokeAgentScopesOptions,
): Promise<number> {
  const { ownerUserId, workspaceId, projectIds, now } = options;
  if (projectIds !== undefined && projectIds.length === 0) {
    return 0;
  }

  const where: FindOptionsWhere<AgentProjectScope> = {
    ownerUserId,
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(projectIds !== undefined ? { projectId: In([...projectIds]) } : {}),
  };

  // Keep blocked rows: disable them, leave the block itself untouched.
  await manager.update(
    AgentProjectScope,
    { ...where, blockedAt: Not(IsNull()) },
    { isEnabled: false, updatedAt: now },
  );

  const result = await manager.delete(AgentProjectScope, {
    ...where,
    blockedAt: IsNull(),
  });
  // Evict the owner's cached PATs once for both the retained blocked rows
  // and the deleted rows so the former-member re-add path is covered too.
  await options.patShield?.evictOwnerCache(ownerUserId);
  return result.affected ?? 0;
}
