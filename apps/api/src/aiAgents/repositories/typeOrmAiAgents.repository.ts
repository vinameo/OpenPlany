import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  type DataSource,
  type EntityManager,
  In,
  IsNull,
} from 'typeorm';
import {
  MAX_AI_AGENTS_PER_OWNER,
  type MyAiAgentResponse,
} from '@repo/contracts';
import { User } from '../../auth/entities/user.entity.js';
import { isUniqueViolation } from '../../common/databaseErrors.js';
import { equalsLowercase } from '../../database/findOperators.js';
import { runTransactionWithRetry } from '../../database/transactionRetry.js';
import { Project } from '../../projects/entities/project.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { AgentProjectScope } from '../entities/agentProjectScope.entity.js';
import {
  AiAgentsRepository,
  type CreateOwnedAiAgentOutcome,
  type ListOwnedAiAgentsOutcome,
  type UpdateOwnedAiAgentOutcome,
} from './aiAgents.repository.js';

const BOT_UNUSABLE_PASSWORD = '!bot-unusable';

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
}
