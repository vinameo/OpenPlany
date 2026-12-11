import { In, type EntityManager, type FindOptionsWhere } from 'typeorm';
import { AgentProjectScope } from './entities/agentProjectScope.entity.js';

export interface RevokeAgentScopesOptions {
  ownerUserId: string;
  workspaceId?: string;
  projectIds?: readonly string[];
}

/**
 * Hard-deletes `agent_project_scopes` rows for an owner across a workspace or specific projects
 * inside the caller's existing transaction (Former project member & offboarding hygiene).
 */
export async function revokeAgentScopesForOwner(
  manager: EntityManager,
  options: RevokeAgentScopesOptions,
): Promise<number> {
  const { ownerUserId, workspaceId, projectIds } = options;
  if (projectIds !== undefined && projectIds.length === 0) {
    return 0;
  }

  const where: FindOptionsWhere<AgentProjectScope> = {
    ownerUserId,
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(projectIds !== undefined ? { projectId: In([...projectIds]) } : {}),
  };

  const result = await manager.delete(AgentProjectScope, where);
  return result.affected ?? 0;
}
