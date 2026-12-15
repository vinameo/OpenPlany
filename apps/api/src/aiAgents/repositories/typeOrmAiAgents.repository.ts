import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, In, IsNull } from 'typeorm';
import {
  AI_AGENTS_PAGE_MAX,
  effectiveProjectRole,
  lowerProjectRole,
  MAX_AI_AGENTS_PER_OWNER,
  PROJECT_ROLE_RANK,
  type MyAiAgentResponse,
  type ProjectAccessPolicies,
  type ProjectAiAgentItemResponse,
  type ProjectAiAgentListResponse,
  type ProjectRole,
} from '@repo/contracts';
import { User } from '../../auth/entities/user.entity.js';
import { isUniqueViolation } from '../../common/databaseErrors.js';
import { equalsLowercase } from '../../database/findOperators.js';
import { runTransactionWithRetry } from '../../database/transactionRetry.js';
import { lockProjectForActor } from '../../projects/access/lockProjectForActor.js';
import type { ProjectAccessResolver } from '../../projects/access/projectAccessResolver.js';
import { Project } from '../../projects/entities/project.entity.js';
import { ProjectMember } from '../../projects/entities/projectMember.entity.js';
import {
  ACTIVE_PROJECT,
  ACTIVE_PROJECT_MEMBER,
} from '../../projects/projectFilters.js';
import { ProjectAccessPolicyStore } from '../../roles/projectAccessPolicyStore.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { WorkspaceMember } from '../../workspaces/entities/workspaceMember.entity.js';
import { loadAgentTelemetry } from '../agentTelemetry.js';
import { countActiveAgentPats } from '../countActiveAgentPats.js';
import { countEnabledProjectsForAgents } from '../countEnabledAgentProjects.js';
import { AgentProjectScope } from '../entities/agentProjectScope.entity.js';
import { PatRedisShieldService } from '../patRedisShield.service.js';
import {
  AiAgentsRepository,
  type CreateOwnedAiAgentOutcome,
  type DisableOwnedAgentProjectScopeOutcome,
  type ListOwnedAiAgentsOutcome,
  type LoadOwnedAgentScopeContextOutcome,
  type OwnerWorkspaceMembershipRow,
  type SetProjectAiAgentBlockedOutcome,
  type StoredAgentScopeRow,
  type UpdateOwnedAiAgentOutcome,
  type UpsertOwnedAgentProjectScopeOutcome,
} from './aiAgents.repository.js';

const BOT_UNUSABLE_PASSWORD = '!bot-unusable';
const OWNER_WORKSPACE_LIST_MAX = 200;

function toMyAiAgentResponse(
  row: User,
  enabledProjectCount: number,
  activeTokenCount: number,
): MyAiAgentResponse {
  return {
    id: row.id,
    handle: row.username,
    displayName: row.displayName ?? '',
    isActive: row.isActive,
    deactivatedByAdmin: row.adminDeactivatedAt !== null,
    enabledProjectCount,
    activeTokenCount,
    lastSeenAt: row.lastActive ? row.lastActive.toISOString() : null,
    loopAlert: null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function buildProjectAiAgentItems(
  manager: EntityManager,
  policies: ProjectAccessPolicies,
  params: {
    workspaceId: string;
    projectId: string;
    scopes: readonly AgentProjectScope[];
    includeOwnerEmail: boolean;
    patShield: PatRedisShieldService;
    now: Date;
  },
): Promise<ProjectAiAgentItemResponse[]> {
  if (params.scopes.length === 0) return [];

  const userIds = Array.from(
    new Set(params.scopes.flatMap((s) => [s.agentUserId, s.ownerUserId])),
  );
  const ownerIds = Array.from(new Set(params.scopes.map((s) => s.ownerUserId)));

  const users = await manager.find(User, { where: { id: In(userIds) } });
  const wsMembers = await manager.find(WorkspaceMember, {
    where: {
      workspaceId: params.workspaceId,
      memberId: In(ownerIds),
      isActive: true,
    },
  });
  const projMembers = await manager.find(ProjectMember, {
    where: {
      ...ACTIVE_PROJECT_MEMBER,
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      memberId: In(ownerIds),
    },
  });

  const userById = new Map(users.map((u) => [u.id, u]));
  const wsRoleByOwner = new Map(wsMembers.map((m) => [m.memberId, m.role]));
  const projRoleByOwner = new Map(projMembers.map((m) => [m.memberId, m.role]));

  const items: ProjectAiAgentItemResponse[] = [];
  for (const scope of params.scopes) {
    const agent = userById.get(scope.agentUserId);
    const owner = userById.get(scope.ownerUserId);
    if (!agent || !owner || agent.maskedAt !== null) continue;

    const ownerRole = effectiveProjectRole(
      {
        workspaceRole: wsRoleByOwner.get(owner.id) ?? null,
        assignedRole: projRoleByOwner.get(owner.id) ?? null,
      },
      policies,
    );

    const canExecute =
      scope.isEnabled &&
      scope.blockedAt === null &&
      agent.isActive &&
      owner.isActive &&
      owner.maskedAt === null &&
      ownerRole !== null;

    items.push({
      agentId: agent.id,
      handle: agent.username,
      displayName: agent.displayName ?? '',
      isAgentActive: agent.isActive,
      isEnabled: scope.isEnabled,
      scopedRole: scope.scopedRole,
      effectiveRole:
        canExecute && ownerRole !== null
          ? lowerProjectRole(ownerRole, scope.scopedRole)
          : null,
      blockedAt: scope.blockedAt ? scope.blockedAt.toISOString() : null,
      blockedById: scope.blockedById,
      owner: {
        id: owner.id,
        displayName: owner.displayName ?? '',
        email:
          params.includeOwnerEmail && owner.maskedAt === null
            ? owner.email
            : null,
        avatarUrl: owner.avatar,
        isActive: owner.isActive,
      },
      lastSeenAt: agent.lastActive ? agent.lastActive.toISOString() : null,
      loopAlert: null,
      createdAt: scope.createdAt.toISOString(),
      updatedAt: scope.updatedAt.toISOString(),
    });
  }

  const telemetry = await loadAgentTelemetry({
    manager,
    patShield: params.patShield,
    agents: items.map((item) => {
      const agent = userById.get(item.agentId);
      return { id: item.agentId, lastActive: agent?.lastActive ?? null };
    }),
    now: params.now,
  });
  for (const item of items) {
    const entry = telemetry.get(item.agentId);
    if (entry !== undefined) {
      item.lastSeenAt = entry.lastSeenAt;
      item.loopAlert = entry.loopAlert;
    }
  }

  return items;
}

@Injectable()
export class TypeOrmAiAgentsRepository extends AiAgentsRepository {
  private readonly logger = new Logger(TypeOrmAiAgentsRepository.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly policyStore: ProjectAccessPolicyStore,
    private readonly patShield: PatRedisShieldService,
  ) {
    super();
  }

  async listOwnedAgents(
    ownerUserId: string,
    now: Date,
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
      {
        ownerUserId,
        agentIds: agents.map((a) => a.id),
      },
    );

    const activePats = await countActiveAgentPats(this.dataSource.manager, {
      agentIds: agents.map((a) => a.id),
      now,
    });

    const items = agents.map((agent) =>
      toMyAiAgentResponse(
        agent,
        counts.get(agent.id) ?? 0,
        activePats.get(agent.id) ?? 0,
      ),
    );
    const telemetry = await loadAgentTelemetry({
      manager: this.dataSource.manager,
      patShield: this.patShield,
      agents,
      now,
    });
    for (const item of items) {
      const entry = telemetry.get(item.id);
      if (entry !== undefined) {
        item.lastSeenAt = entry.lastSeenAt;
        item.loopAlert = entry.loopAlert;
      }
    }
    return { kind: 'ok', items };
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
            // Hold columns (Change 0005): explicit nulls so the strict
            // `!== null` mapping reports deactivatedByAdmin: false for the
            // freshly created agent (undefined would read as a hold).
            adminDeactivatedAt: null,
            adminDeactivatedById: null,
          });

          const saved = await manager.save(User, entity);
          // A freshly created agent holds zero active keys (T03).
          return {
            kind: 'created',
            agent: toMyAiAgentResponse(saved, 0, 0),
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
    const outcome = await runTransactionWithRetry(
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

        // An Instance admin hold can only be lifted on the admin endpoint:
        // refuse the whole write (displayName included) when the owner tries
        // to reactivate a held agent (Change 0005).
        if (params.isActive === true && agent.adminDeactivatedAt !== null) {
          return { kind: 'admin_deactivated' };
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

        const counts = await countEnabledProjectsForAgents(manager, {
          ownerUserId: params.ownerUserId,
          agentIds: [agent.id],
        });

        const activePats = await countActiveAgentPats(manager, {
          agentIds: [agent.id],
          now: params.now,
        });

        return {
          kind: 'updated',
          agent: toMyAiAgentResponse(
            agent,
            counts.get(agent.id) ?? 0,
            activePats.get(agent.id) ?? 0,
          ),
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
    if (outcome.kind === 'updated' && params.isActive === false) {
      await this.patShield.evictAgentCache(params.agentId);
    }
    return outcome;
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
    const outcome = await runTransactionWithRetry(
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
    if (outcome.kind === 'ok') {
      await this.patShield.evictAgentCache(params.agentId);
    }
    return outcome;
  }

  async disableOwnedAgentProjectScope(params: {
    ownerUserId: string;
    agentId: string;
    projectId: string;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<DisableOwnedAgentProjectScopeOutcome> {
    const outcome = await runTransactionWithRetry(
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
    if (outcome.kind === 'ok') {
      await this.patShield.evictAgentCache(params.agentId);
    }
    return outcome;
  }

  async listProjectAiAgents(params: {
    workspaceId: string;
    projectId: string;
    includeOwnerEmail: boolean;
    now: Date;
  }): Promise<ProjectAiAgentListResponse> {
    const manager = this.dataSource.manager;

    // Every agent scoped to the project is listed (enabled, blocked by a
    // Project Admin, and disabled by its owner alike) — the spec's Project
    // visibility scenario requires all scoped rows, and each item reports
    // isEnabled/blockedAt/effectiveRole so the UI can badge the state.
    const qb = manager
      .createQueryBuilder(AgentProjectScope, 's')
      .innerJoin(
        User,
        'agent',
        'agent.id = s.agentUserId AND agent.isBot = true AND agent.maskedAt IS NULL',
      )
      .where({
        workspaceId: params.workspaceId,
        projectId: params.projectId,
      })
      .orderBy('s.createdAt', 'ASC')
      .addOrderBy('s.id', 'ASC')
      .take(AI_AGENTS_PAGE_MAX);

    const [scopes, total] = await qb.getManyAndCount();
    const items = await buildProjectAiAgentItems(
      manager,
      this.policyStore.policies(),
      {
        workspaceId: params.workspaceId,
        projectId: params.projectId,
        scopes,
        includeOwnerEmail: params.includeOwnerEmail,
        patShield: this.patShield,
        now: params.now,
      },
    );

    return { items, total };
  }

  async setProjectAiAgentBlocked(params: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    agentId: string;
    blocked: boolean;
    includeOwnerEmail: boolean;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<SetProjectAiAgentBlockedOutcome> {
    const outcome = await runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<SetProjectAiAgentBlockedOutcome> => {
        const locked = await lockProjectForActor(manager, params.resolver, {
          workspaceId: params.workspaceId,
          projectId: params.projectId,
          actorId: params.actorId,
          projectLock: 'pessimistic_read',
        });
        if (locked.kind === 'project_gone') {
          return { kind: 'project_not_found' };
        }
        if (locked.kind === 'actor_inactive') {
          return { kind: 'actor_inactive' };
        }
        if (
          locked.kind === 'forbidden' ||
          !locked.access.permissions.includes('project.members.manage')
        ) {
          return { kind: 'project_forbidden' };
        }

        const scope = await manager.findOne(AgentProjectScope, {
          where: {
            workspaceId: params.workspaceId,
            projectId: params.projectId,
            agentUserId: params.agentId,
          },
          lock: { mode: 'for_no_key_update' },
        });
        if (!scope) {
          return { kind: 'agent_not_found' };
        }

        const agent = await manager.findOne(User, {
          where: {
            id: params.agentId,
            isBot: true,
            maskedAt: IsNull(),
          },
          lock: { mode: 'pessimistic_read' },
        });
        if (!agent) {
          return { kind: 'agent_not_found' };
        }

        if (params.blocked && scope.blockedAt === null) {
          await manager.update(
            AgentProjectScope,
            { id: scope.id },
            {
              blockedAt: params.now,
              blockedById: params.actorId,
              updatedAt: params.now,
            },
          );
          scope.blockedAt = params.now;
          scope.blockedById = params.actorId;
          scope.updatedAt = params.now;
        } else if (
          !params.blocked &&
          (scope.blockedAt !== null || scope.blockedById !== null)
        ) {
          await manager.update(
            AgentProjectScope,
            { id: scope.id },
            {
              blockedAt: null,
              blockedById: null,
              updatedAt: params.now,
            },
          );
          scope.blockedAt = null;
          scope.blockedById = null;
          scope.updatedAt = params.now;
        }

        const [item] = await buildProjectAiAgentItems(
          manager,
          this.policyStore.policies(),
          {
            workspaceId: params.workspaceId,
            projectId: params.projectId,
            scopes: [scope],
            includeOwnerEmail: params.includeOwnerEmail,
            patShield: this.patShield,
            now: params.now,
          },
        );
        if (!item) {
          return { kind: 'agent_not_found' };
        }

        return { kind: 'ok', item };
      },
      {
        maxAttempts: 3,
        onRetry: (attempt) =>
          this.logger.warn(
            `ai_agents.project_block_retry attempt=${attempt} projectId=${params.projectId} agentId=${params.agentId}`,
          ),
      },
    );
    if (outcome.kind === 'ok') {
      await this.patShield.evictAgentCache(params.agentId);
    }
    return outcome;
  }
}
