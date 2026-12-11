import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  Brackets,
  type DataSource,
  type EntityManager,
  In,
  IsNull,
} from 'typeorm';
import {
  ADMIN_USERS_PAGE_SIZE,
  adminUserSearchTerms,
  type AdminAiAgentListQuery,
  type AdminAiAgentListResponse,
  type AdminAiAgentResponse,
} from '@repo/contracts';
import { AgentProjectScope } from '../../../aiAgents/entities/agentProjectScope.entity.js';
import { User } from '../../../auth/entities/user.entity.js';
import { containsIgnoringCaseAndAccentsSql } from '../../../database/findOperators.js';
import { runTransactionWithRetry } from '../../../database/transactionRetry.js';
import { Project } from '../../../projects/entities/project.entity.js';
import { Workspace } from '../../../workspaces/entities/workspace.entity.js';
import { isActiveInstanceAdmin } from '../../repositories/adminUsersRepository.js';
import {
  AdminAiAgentsRepository,
  type UpdateAdminAiAgentStatusOutcome,
} from './adminAiAgents.repository.js';

async function countEnabledProjectsByAgentId(
  manager: EntityManager,
  agentIds: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (agentIds.length === 0) return counts;

  const activeScopes = await manager
    .createQueryBuilder(AgentProjectScope, 's')
    .innerJoin(Project, 'p', 'p.id = s.projectId AND p.deletedAt IS NULL')
    .innerJoin(Workspace, 'w', 'w.id = s.workspaceId AND w.deletedAt IS NULL')
    .where({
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

function toAdminAiAgentResponse(
  agent: User,
  owner: User,
  enabledProjectCount: number,
): AdminAiAgentResponse {
  return {
    id: agent.id,
    handle: agent.username,
    displayName: agent.displayName ?? '',
    isActive: agent.isActive,
    enabledProjectCount,
    owner: {
      id: owner.id,
      displayName: owner.displayName ?? '',
      email: owner.maskedAt === null ? owner.email : null,
      avatarUrl: owner.avatar,
      isActive: owner.isActive,
    },
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
  };
}

@Injectable()
export class TypeOrmAdminAiAgentsRepository extends AdminAiAgentsRepository {
  private readonly logger = new Logger(TypeOrmAdminAiAgentsRepository.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async list(query: AdminAiAgentListQuery): Promise<AdminAiAgentListResponse> {
    const manager = this.dataSource.manager;
    const page = Math.max(1, query.page ?? 1);
    const skip = (page - 1) * ADMIN_USERS_PAGE_SIZE;

    const qb = manager
      .createQueryBuilder(User, 'agent')
      .innerJoin(User, 'owner', 'owner.id = agent.ownerUserId')
      .where({
        isBot: true,
        maskedAt: IsNull(),
      });

    if (query.status === 'active') {
      qb.andWhere({ isActive: true });
    } else if (query.status === 'inactive') {
      qb.andWhere({ isActive: false });
    }

    adminUserSearchTerms(query.search).forEach((term, index) => {
      const normalizedTerm = term.startsWith('@') ? term.slice(1) : term;
      if (!normalizedTerm) return;
      const paramName = `admin_agent_term_${index}`;
      qb.andWhere(
        new Brackets((sub) => {
          sub
            .where(containsIgnoringCaseAndAccentsSql('agent.username', paramName))
            .orWhere(
              containsIgnoringCaseAndAccentsSql('agent.displayName', paramName),
            )
            .orWhere(
              containsIgnoringCaseAndAccentsSql('owner.displayName', paramName),
            )
            .orWhere(containsIgnoringCaseAndAccentsSql('owner.email', paramName));
        }),
        { [paramName]: normalizedTerm },
      );
    });

    qb.orderBy('agent.createdAt', 'DESC')
      .addOrderBy('agent.id', 'DESC')
      .skip(skip)
      .take(ADMIN_USERS_PAGE_SIZE);

    const [agents, total] = await qb.getManyAndCount();
    if (agents.length === 0) {
      return {
        items: [],
        total,
        page,
        pageSize: ADMIN_USERS_PAGE_SIZE,
      };
    }

    const ownerIds = Array.from(
      new Set(
        agents
          .map((a) => a.ownerUserId)
          .filter((id): id is string => id !== null),
      ),
    );
    const owners = await manager.find(User, { where: { id: In(ownerIds) } });
    const counts = await countEnabledProjectsByAgentId(
      manager,
      agents.map((a) => a.id),
    );
    const ownerById = new Map(owners.map((o) => [o.id, o]));

    const items: AdminAiAgentResponse[] = [];
    for (const agent of agents) {
      const owner = agent.ownerUserId
        ? ownerById.get(agent.ownerUserId)
        : undefined;
      if (!owner) continue;
      items.push(
        toAdminAiAgentResponse(agent, owner, counts.get(agent.id) ?? 0),
      );
    }

    return {
      items,
      total,
      page,
      pageSize: ADMIN_USERS_PAGE_SIZE,
    };
  }

  async updateStatus(params: {
    actorId: string;
    agentId: string;
    isActive: boolean;
    now: Date;
  }): Promise<UpdateAdminAiAgentStatusOutcome> {
    return runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<UpdateAdminAiAgentStatusOutcome> => {
        // Lock rows in id ASC order to prevent deadlocks across concurrent admin writes
        const lockIds = Array.from(new Set([params.actorId, params.agentId]));
        const lockedRows = await manager.find(User, {
          where: { id: In(lockIds) },
          order: { id: 'ASC' },
          lock: { mode: 'for_no_key_update' },
        });
        const rowById = new Map(lockedRows.map((r) => [r.id, r]));

        const actor = rowById.get(params.actorId);
        if (!actor || !isActiveInstanceAdmin(actor)) {
          return { kind: 'actor_forbidden' };
        }

        const agent = rowById.get(params.agentId);
        if (!agent || !agent.isBot || agent.maskedAt !== null || !agent.ownerUserId) {
          return { kind: 'agent_not_found' };
        }

        if (agent.isActive !== params.isActive) {
          await manager.update(
            User,
            { id: agent.id },
            {
              isActive: params.isActive,
              updatedAt: params.now,
            },
          );
          agent.isActive = params.isActive;
          agent.updatedAt = params.now;
        }

        const owner = await manager.findOne(User, {
          where: { id: agent.ownerUserId },
        });
        if (!owner) {
          return { kind: 'agent_not_found' };
        }

        const counts = await countEnabledProjectsByAgentId(manager, [agent.id]);
        return {
          kind: 'ok',
          agent: toAdminAiAgentResponse(
            agent,
            owner,
            counts.get(agent.id) ?? 0,
          ),
        };
      },
      {
        maxAttempts: 3,
        onRetry: (attempt) =>
          this.logger.warn(
            `admin.ai_agents.status_retry attempt=${attempt} actorId=${params.actorId} agentId=${params.agentId}`,
          ),
      },
    );
  }
}
