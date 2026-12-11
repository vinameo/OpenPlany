import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  type DataSource,
  type EntityManager,
  In,
  IsNull,
} from 'typeorm';
import {
  lowerProjectRole,
  MAX_AI_AGENTS_PER_OWNER,
  PROJECT_ROLE_RANK,
  type MyAiAgentResponse,
  type ProjectRole,
} from '@repo/contracts';
import { User } from '../../auth/entities/user.entity.js';
import { isUniqueViolation } from '../../common/databaseErrors.js';
import { equalsLowercase } from '../../database/findOperators.js';
import { runTransactionWithRetry } from '../../database/transactionRetry.js';
import { lockProjectForActor } from '../../projects/access/lockProjectForActor.js';
import type { ProjectAccessResolver } from '../../projects/access/projectAccessResolver.js';
import { Project } from '../../projects/entities/project.entity.js';
import { ACTIVE_PROJECT } from '../../projects/projectFilters.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { WorkspaceMember } from '../../workspaces/entities/workspaceMember.entity.js';
import { AgentProjectScope } from '../entities/agentProjectScope.entity.js';
import {
  AiAgentsRepository,
  type CreateOwnedAiAgentOutcome,
  type DisableOwnedAgentProjectScopeOutcome,
  type ListOwnedAiAgentsOutcome,
  type LoadOwnedAgentScopeContextOutcome,
  type OwnerWorkspaceMembershipRow,
  type StoredAgentScopeRow,
  type UpdateOwnedAiAgentOutcome,
  type UpsertOwnedAgentProjectScopeOutcome,
} from './aiAgents.repository.js';

const BOT_UNUSABLE_PASSWORD = '!bot-unusable';
const OWNER_WORKSPACE_LIST_MAX = 200;

function toMyAiAgentResponse(
  row: User,
  enabledProjectCount: number,
): MyAiAgentResponse {
  return {
    id: row.id,
    handle: row.username,
    displayName: row.displayName ?? '',
    isActive: row.isActive,
    enabledProjectCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function countEnabledProjectsForAgents(
  manager: EntityManager,
  ownerUserId: string,
  agentIds: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (agentIds.length === 0) return counts;

  const activeScopes = await manager
    .createQueryBuilder(AgentProjectScope, 's')
    .innerJoin(Project, 'p', 'p.id = s.projectId AND p.deletedAt IS NULL')
    .innerJoin(Workspace, 'w', 'w.id = s.workspaceId AND w.deletedAt IS NULL')
    .where({
      ownerUserId,
      agentUserId: In([...agentIds]),
      isEnabled: true,
      blockedAt: IsNull(),
    })
    .getMany();

  for (const scope of activeScopes) {
    counts.set(scope.agentUserId, (counts.get(scope.agentUserId) ?? 0) + 1);
  }
  return counts;
}

@Injectable()
export class TypeOrmAiAgentsRepository extends AiAgentsRepository {
  private readonly logger = new Logger(TypeOrmAiAgentsRepository.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async listOwnedAgents(
    ownerUserId: string,
  ): Promise<ListOwnedAiAgentsOutcome> {
    const owner = await this.dataSource.manager.findOne(User, {
      where: { id: ownerUserId },
    });
    if (!owner || !owner.isActive || owner.maskedAt !== null) {
      return { kind: 'owner_inactive' };
    }
    if (owner.isBot) {
      return { kind: 'owner_is_bot' };
    }

    const agents = await this.dataSource.manager.find(User, {
      where: {
        ownerUserId,
        isBot: true,
        maskedAt: IsNull(),
      },
      order: { createdAt: 'ASC', id: 'ASC' },
      take: MAX_AI_AGENTS_PER_OWNER,
    });

    const counts = await countEnabledProjectsForAgents(
      this.dataSource.manager,
      ownerUserId,
      agents.map((a) => a.id),
    );

    return {
      kind: 'ok',
      items: agents.map((agent) =>
        toMyAiAgentResponse(agent, counts.get(agent.id) ?? 0),
      ),
    };
  }

  async createOwnedAgent(params: {
    ownerUserId: string;
    handle: string;
    displayName: string;
    now: Date;
  }): Promise<CreateOwnedAiAgentOutcome> {
    try {
      return await runTransactionWithRetry(
        this.dataSource,
        async (manager): Promise<CreateOwnedAiAgentOutcome> => {
          const owner = await manager.findOne(User, {
            where: { id: params.ownerUserId },
            lock: { mode: 'for_no_key_update' },
          });
          if (!owner || !owner.isActive || owner.maskedAt !== null) {
            return { kind: 'owner_inactive' };
          }
          if (owner.isBot) {
            return { kind: 'owner_is_bot' };
          }

          const ownedCount = await manager.count(User, {
            where: {
              ownerUserId: params.ownerUserId,
              isBot: true,
              maskedAt: IsNull(),
            },
          });
          if (ownedCount >= MAX_AI_AGENTS_PER_OWNER) {
            return { kind: 'quota_exceeded' };
          }

          const handleExists = await manager.exists(User, {
            where: { username: equalsLowercase(params.handle) },
          });
          if (handleExists) {
            return { kind: 'handle_taken' };
          }

          const entity = manager.create(User, {
            password: BOT_UNUSABLE_PASSWORD,
            username: params.handle,
            email: null,
            firstName: '',
            lastName: '',
            displayName: params.displayName,
            avatar: null,
            timezone: owner.timezone || 'UTC',
            dateJoined: params.now,
            createdAt: params.now,
            updatedAt: params.now,
            lastLogin: null,
            lastLoginTime: null,
            lastLogoutTime: null,
            lastActive: null,
            lastLoginIp: null,
            lastLogoutIp: null,
            lastLoginMedium: null,
            lastLoginUserAgent: null,
            isActive: true,
            isBot: true,
            maskedAt: null,
            isManaged: false,
            isPasswordAutoset: true,
            isPasswordExpired: false,
            isPasswordResetRequired: false,
            isEmailVerified: false,
            isSuperuser: false,
            isStaff: false,
            lastWorkspaceId: null,
            createdById: params.ownerUserId,
            ownerUserId: params.ownerUserId,
          });

          const saved = await manager.save(User, entity);
          return {
            kind: 'created',
            agent: toMyAiAgentResponse(saved, 0),
          };
        },
        {
          maxAttempts: 3,
          onRetry: (attempt) =>
            this.logger.warn(
              `ai_agents.create_retry attempt=${attempt} ownerId=${params.ownerUserId}`,
            ),
        },
      );
    } catch (error) {
      if (
        isUniqueViolation(error, 'users_username_lower_key') ||
        isUniqueViolation(error, 'users_username_key')
      ) {
        return { kind: 'handle_taken' };
      }
      throw error;
    }
  }

  async updateOwnedAgent(params: {
    ownerUserId: string;
    agentId: string;
    displayName?: string;
    isActive?: boolean;
    now: Date;
  }): Promise<UpdateOwnedAiAgentOutcome> {
    return runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<UpdateOwnedAiAgentOutcome> => {
        const owner = await manager.findOne(User, {
          where: { id: params.ownerUserId },
          lock: { mode: 'for_no_key_update' },
        });
        if (!owner || !owner.isActive || owner.maskedAt !== null) {
          return { kind: 'owner_inactive' };
        }
        if (owner.isBot) {
          return { kind: 'owner_is_bot' };
        }

        const agent = await manager.findOne(User, {
          where: {
            id: params.agentId,
            ownerUserId: params.ownerUserId,
            isBot: true,
            maskedAt: IsNull(),
          },
          lock: { mode: 'for_no_key_update' },
        });
        if (!agent) {
          return { kind: 'not_found' };
        }

        const nextDisplayName = params.displayName ?? agent.displayName ?? '';
        const nextIsActive = params.isActive ?? agent.isActive;

        await manager.update(
          User,
          { id: agent.id },
          {
            displayName: nextDisplayName,
            isActive: nextIsActive,
            updatedAt: params.now,
          },
        );

        agent.displayName = nextDisplayName;
        agent.isActive = nextIsActive;
        agent.updatedAt = params.now;

        const counts = await countEnabledProjectsForAgents(
          manager,
          params.ownerUserId,
          [agent.id],
        );

        return {
          kind: 'updated',
          agent: toMyAiAgentResponse(agent, counts.get(agent.id) ?? 0),
        };
      },
      {
        maxAttempts: 3,
        onRetry: (attempt) =>
          this.logger.warn(
            `ai_agents.update_retry attempt=${attempt} agentId=${params.agentId}`,
          ),
      },
    );
  }

  async loadOwnedAgentScopeContext(params: {
    ownerUserId: string;
    agentId: string;
  }): Promise<LoadOwnedAgentScopeContextOutcome> {
    const manager = this.dataSource.manager;
    const owner = await manager.findOne(User, {
      where: { id: params.ownerUserId },
    });
    if (!owner || !owner.isActive || owner.maskedAt !== null) {
      return { kind: 'owner_inactive' };
    }
    if (owner.isBot) {
      return { kind: 'owner_is_bot' };
    }

    const agent = await manager.findOne(User, {
      where: {
        id: params.agentId,
        ownerUserId: params.ownerUserId,
        isBot: true,
        maskedAt: IsNull(),
      },
    });
    if (!agent) {
      return { kind: 'agent_not_found' };
    }

    const memberships = await manager.find(WorkspaceMember, {
      where: {
        memberId: params.ownerUserId,
        isActive: true,
      },
      take: OWNER_WORKSPACE_LIST_MAX,
    });

    let workspaces: OwnerWorkspaceMembershipRow[] = [];
    if (memberships.length > 0) {
      const roleByWsId = new Map(
        memberships.map((m) => [m.workspaceId, m.role]),
      );
      const liveWorkspaces = await manager.find(Workspace, {
        where: {
          id: In([...roleByWsId.keys()]),
          deletedAt: IsNull(),
        },
        order: { createdAt: 'ASC', id: 'ASC' },
      });
      workspaces = liveWorkspaces.map((ws) => ({
        workspaceId: ws.id,
        workspaceSlug: ws.slug,
        workspaceName: ws.name,
        workspaceRole: roleByWsId.get(ws.id)!,
      }));
    }

    const scopeRows = await manager.find(AgentProjectScope, {
      where: {
        ownerUserId: params.ownerUserId,
        agentUserId: params.agentId,
      },
    });

    const scopesByProjectId = new Map<string, StoredAgentScopeRow>(
      scopeRows.map((s) => [
        s.projectId,
        {
          projectId: s.projectId,
          scopedRole: s.scopedRole,
          isEnabled: s.isEnabled,
          blockedAt: s.blockedAt,
        },
      ]),
    );

    return {
      kind: 'ok',
      workspaces,
      scopesByProjectId,
    };
  }

  async upsertOwnedAgentProjectScope(params: {
    ownerUserId: string;
    agentId: string;
    projectId: string;
    scopedRole: ProjectRole;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<UpsertOwnedAgentProjectScopeOutcome> {
    return runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<UpsertOwnedAgentProjectScopeOutcome> => {
        const owner = await manager.findOne(User, {
          where: { id: params.ownerUserId },
          lock: { mode: 'pessimistic_read' },
        });
        if (!owner || !owner.isActive || owner.maskedAt !== null) {
          return { kind: 'owner_inactive' };
        }
        if (owner.isBot) {
          return { kind: 'owner_is_bot' };
        }

        const agent = await manager.findOne(User, {
          where: {
            id: params.agentId,
            ownerUserId: params.ownerUserId,
            isBot: true,
            maskedAt: IsNull(),
          },
          lock: { mode: 'for_no_key_update' },
        });
        if (!agent) {
          return { kind: 'agent_not_found' };
        }

        const projectMeta = await manager.findOne(Project, {
          where: { ...ACTIVE_PROJECT, id: params.projectId },
        });
        if (!projectMeta) {
          return { kind: 'project_not_found' };
        }

        const workspace = await manager.findOne(Workspace, {
          where: { id: projectMeta.workspaceId, deletedAt: IsNull() },
        });
        if (!workspace) {
          return { kind: 'project_not_found' };
        }

        const locked = await lockProjectForActor(manager, params.resolver, {
          workspaceId: workspace.id,
          projectId: projectMeta.id,
          actorId: params.ownerUserId,
          projectLock: 'pessimistic_read',
        });
        if (locked.kind === 'project_gone') {
          return { kind: 'project_not_found' };
        }
        if (locked.kind === 'actor_inactive') {
          return { kind: 'owner_inactive' };
        }
        if (locked.kind === 'forbidden') {
          return { kind: 'project_forbidden' };
        }

        const existing = await manager.findOne(AgentProjectScope, {
          where: {
            projectId: locked.project.id,
            agentUserId: params.agentId,
          },
          lock: { mode: 'for_no_key_update' },
        });

        if (existing && existing.blockedAt !== null) {
          return { kind: 'blocked_by_admin' };
        }

        const ownerEffectiveRole = locked.access.role;
        if (
          PROJECT_ROLE_RANK[params.scopedRole] >
          PROJECT_ROLE_RANK[ownerEffectiveRole]
        ) {
          return { kind: 'exceeds_owner_role', ownerEffectiveRole };
        }

        if (existing) {
          await manager.update(
            AgentProjectScope,
            { id: existing.id },
            {
              workspaceId: workspace.id,
              ownerUserId: params.ownerUserId,
              scopedRole: params.scopedRole,
              isEnabled: true,
              updatedAt: params.now,
            },
          );
        } else {
          await manager.insert(AgentProjectScope, {
            workspaceId: workspace.id,
            projectId: locked.project.id,
            agentUserId: params.agentId,
            ownerUserId: params.ownerUserId,
            scopedRole: params.scopedRole,
            isEnabled: true,
            blockedAt: null,
            blockedById: null,
            createdAt: params.now,
            updatedAt: params.now,
          });
        }

        return {
          kind: 'ok',
          item: {
            projectId: locked.project.id,
            projectIdentifier: locked.project.identifier,
            projectName: locked.project.name,
            workspaceId: workspace.id,
            workspaceSlug: workspace.slug,
            workspaceName: workspace.name,
            ownerEffectiveRole,
            isEnabled: true,
            scopedRole: params.scopedRole,
            effectiveRole: lowerProjectRole(
              ownerEffectiveRole,
              params.scopedRole,
            ),
            blockedAt: null,
          },
        };
      },
      {
        maxAttempts: 3,
        retryOnUnique: 'agent_project_scopes_project_agent_key',
        onRetry: (attempt) =>
          this.logger.warn(
            `ai_agents.scope_upsert_retry attempt=${attempt} agentId=${params.agentId} projectId=${params.projectId}`,
          ),
      },
    );
  }

  async disableOwnedAgentProjectScope(params: {
    ownerUserId: string;
    agentId: string;
    projectId: string;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<DisableOwnedAgentProjectScopeOutcome> {
    return runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<DisableOwnedAgentProjectScopeOutcome> => {
        const owner = await manager.findOne(User, {
          where: { id: params.ownerUserId },
          lock: { mode: 'pessimistic_read' },
        });
        if (!owner || !owner.isActive || owner.maskedAt !== null) {
          return { kind: 'owner_inactive' };
        }
        if (owner.isBot) {
          return { kind: 'owner_is_bot' };
        }

        const agent = await manager.findOne(User, {
          where: {
            id: params.agentId,
            ownerUserId: params.ownerUserId,
            isBot: true,
            maskedAt: IsNull(),
          },
          lock: { mode: 'for_no_key_update' },
        });
        if (!agent) {
          return { kind: 'agent_not_found' };
        }

        const projectMeta = await manager.findOne(Project, {
          where: { ...ACTIVE_PROJECT, id: params.projectId },
        });
        if (!projectMeta) {
          return { kind: 'project_not_found' };
        }

        const workspace = await manager.findOne(Workspace, {
          where: { id: projectMeta.workspaceId, deletedAt: IsNull() },
        });
        if (!workspace) {
          return { kind: 'project_not_found' };
        }

        const locked = await lockProjectForActor(manager, params.resolver, {
          workspaceId: workspace.id,
          projectId: projectMeta.id,
          actorId: params.ownerUserId,
          projectLock: 'pessimistic_read',
        });
        if (locked.kind === 'project_gone') {
          return { kind: 'project_not_found' };
        }
        if (locked.kind === 'actor_inactive') {
          return { kind: 'owner_inactive' };
        }
        if (locked.kind === 'forbidden') {
          return { kind: 'project_forbidden' };
        }

        const existing = await manager.findOne(AgentProjectScope, {
          where: {
            projectId: locked.project.id,
            agentUserId: params.agentId,
          },
          lock: { mode: 'for_no_key_update' },
        });

        // Never clear blockedAt or blockedById when owner disables scope (TC20)
        if (existing && existing.isEnabled) {
          await manager.update(
            AgentProjectScope,
            { id: existing.id },
            {
              isEnabled: false,
              updatedAt: params.now,
            },
          );
        }

        return {
          kind: 'ok',
          item: {
            projectId: locked.project.id,
            projectIdentifier: locked.project.identifier,
            projectName: locked.project.name,
            workspaceId: workspace.id,
            workspaceSlug: workspace.slug,
            workspaceName: workspace.name,
            ownerEffectiveRole: locked.access.role,
            isEnabled: false,
            scopedRole: existing?.scopedRole ?? null,
            effectiveRole: null,
            blockedAt: existing?.blockedAt
              ? existing.blockedAt.toISOString()
              : null,
          },
        };
      },
      {
        maxAttempts: 3,
        onRetry: (attempt) =>
          this.logger.warn(
            `ai_agents.scope_disable_retry attempt=${attempt} agentId=${params.agentId} projectId=${params.projectId}`,
          ),
      },
    );
  }
}
