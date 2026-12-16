import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  Brackets,
  type DataSource,
  type EntityManager,
  In,
  IsNull,
  MoreThan,
  type SelectQueryBuilder,
} from 'typeorm';
import {
  ADMIN_USERS_PAGE_SIZE,
  adminUserSearchTerms,
  type AdminAiAgentListQuery,
  type AdminAiAgentListResponse,
  type AdminAiAgentResponse,
} from '@repo/contracts';
import { loadAgentTelemetry } from '../../../aiAgents/agentTelemetry.js';
import { countEnabledProjectsForAgents } from '../../../aiAgents/countEnabledAgentProjects.js';
import { PersonalAccessToken } from '../../../aiAgents/entities/personalAccessToken.entity.js';
import { PatRedisShieldService } from '../../../aiAgents/patRedisShield.service.js';
import { User } from '../../../auth/entities/user.entity.js';
import { containsIgnoringCaseAndAccentsSql } from '../../../database/findOperators.js';
import { runTransactionWithRetry } from '../../../database/transactionRetry.js';
import { isActiveInstanceAdmin } from '../../repositories/adminUsersRepository.js';
import {
  AdminAiAgentsRepository,
  type UpdateAdminAiAgentStatusOutcome,
} from './adminAiAgents.repository.js';

function createAdminAgentsBaseQuery(
  manager: EntityManager,
  query: AdminAiAgentListQuery,
): SelectQueryBuilder<User> {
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

  return qb;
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
    adminDeactivatedAt: agent.adminDeactivatedAt
      ? agent.adminDeactivatedAt.toISOString()
      : null,
    enabledProjectCount,
    lastSeenAt: agent.lastActive ? agent.lastActive.toISOString() : null,
    loopAlert: null,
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

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly patShield: PatRedisShieldService,
  ) {
    super();
  }

  async list(
    query: AdminAiAgentListQuery,
    now: Date,
  ): Promise<AdminAiAgentListResponse> {
    const manager = this.dataSource.manager;
    const page = Math.max(1, query.page ?? 1);
    const skip = (page - 1) * ADMIN_USERS_PAGE_SIZE;
    const loopingAgentIds = await this.resolveLoopingAgentIds(now);
    const loopingCount =
      loopingAgentIds.length === 0
        ? 0
        : await createAdminAgentsBaseQuery(manager, query)
            .andWhere('agent.id IN (:...loopingAgentIds)', { loopingAgentIds })
            .getCount();

    if (query.looping === true && loopingAgentIds.length === 0) {
      return {
        items: [],
        total: 0,
        page,
        pageSize: ADMIN_USERS_PAGE_SIZE,
        loopingCount: 0,
      };
    }

    const qb = createAdminAgentsBaseQuery(manager, query);
    if (query.looping === true) {
      qb.andWhere('agent.id IN (:...loopingAgentIds)', { loopingAgentIds });
    }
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
        loopingCount,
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
    const counts = await countEnabledProjectsForAgents(manager, {
      agentIds: agents.map((a) => a.id),
    });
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

    const telemetry = await loadAgentTelemetry({
      manager,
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

    return {
      items,
      total,
      page,
      pageSize: ADMIN_USERS_PAGE_SIZE,
      loopingCount,
    };
  }

  private async resolveLoopingAgentIds(now: Date): Promise<string[]> {
    const trippedPatIds = await this.patShield.getActiveTrippedPatIds(now);
    if (trippedPatIds.length === 0) return [];
    const pats = await this.dataSource.manager.find(PersonalAccessToken, {
      where: {
        id: In(trippedPatIds),
        revokedAt: IsNull(),
        expiresAt: MoreThan(now),
      },
      select: { id: true, agentUserId: true },
    });
    return Array.from(new Set(pats.map((pat) => pat.agentUserId)));
  }

  async updateStatus(params: {
    actorId: string;
    agentId: string;
    isActive: boolean;
    now: Date;
  }): Promise<UpdateAdminAiAgentStatusOutcome> {
    const outcome = await runTransactionWithRetry(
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
        if (
          !agent ||
          !agent.isBot ||
          agent.maskedAt !== null ||
          !agent.ownerUserId
        ) {
          return { kind: 'agent_not_found' };
        }

        if (!params.isActive) {
          // Admin deactivation is a sticky hold: always write is_active = false
          // (even when the owner had already paused the agent) and stamp the
          // hold once; an existing stamp is kept (Change 0005).
          const unstamped = agent.adminDeactivatedAt === null;
          await manager.update(
            User,
            { id: agent.id },
            {
              isActive: false,
              ...(unstamped
                ? {
                    adminDeactivatedAt: params.now,
                    adminDeactivatedById: params.actorId,
                  }
                : {}),
              updatedAt: params.now,
            },
          );
          agent.isActive = false;
          if (unstamped) {
            agent.adminDeactivatedAt = params.now;
            agent.adminDeactivatedById = params.actorId;
          }
          agent.updatedAt = params.now;
        } else if (!agent.isActive || agent.adminDeactivatedAt !== null) {
          // Admin activation is the only way to clear the hold.
          await manager.update(
            User,
            { id: agent.id },
            {
              isActive: true,
              adminDeactivatedAt: null,
              adminDeactivatedById: null,
              updatedAt: params.now,
            },
          );
          agent.isActive = true;
          agent.adminDeactivatedAt = null;
          agent.adminDeactivatedById = null;
          agent.updatedAt = params.now;
        }

        const owner = await manager.findOne(User, {
          where: { id: agent.ownerUserId },
        });
        if (!owner) {
          return { kind: 'agent_not_found' };
        }

        const counts = await countEnabledProjectsForAgents(manager, {
          agentIds: [agent.id],
        });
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
    // Post-commit eviction on every admin deactivation, including an already
    // paused agent (Change 0005 clarification).
    if (outcome.kind === 'ok' && !params.isActive) {
      await this.patShield.evictAgentCache(params.agentId);
    }
    return outcome;
  }
}
