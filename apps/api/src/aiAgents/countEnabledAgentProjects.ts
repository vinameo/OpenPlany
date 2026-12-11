import { In, IsNull, type EntityManager, type FindOptionsWhere } from 'typeorm';
import { Project } from '../projects/entities/project.entity.js';
import { Workspace } from '../workspaces/entities/workspace.entity.js';
import { AgentProjectScope } from './entities/agentProjectScope.entity.js';

export interface CountEnabledAgentProjectsOptions {
  agentIds: readonly string[];
  ownerUserId?: string;
}

export async function countEnabledProjectsForAgents(
  manager: EntityManager,
  options: CountEnabledAgentProjectsOptions,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (options.agentIds.length === 0) return counts;

  const where: FindOptionsWhere<AgentProjectScope> = {
    agentUserId: In([...options.agentIds]),
    isEnabled: true,
    blockedAt: IsNull(),
    ...(options.ownerUserId !== undefined
      ? { ownerUserId: options.ownerUserId }
      : {}),
  };

  const activeScopes = await manager
    .createQueryBuilder(AgentProjectScope, 's')
    .innerJoin(Project, 'p', 'p.id = s.projectId AND p.deletedAt IS NULL')
    .innerJoin(Workspace, 'w', 'w.id = s.workspaceId AND w.deletedAt IS NULL')
    .where(where)
    .getMany();

  for (const scope of activeScopes) {
    counts.set(scope.agentUserId, (counts.get(scope.agentUserId) ?? 0) + 1);
  }
  return counts;
}
