import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, IsNull, MoreThan } from 'typeorm';
import { PAT_MAX_ACTIVE_PER_AGENT } from '@repo/contracts';
import { User } from '../../auth/entities/user.entity.js';
import { runTransactionWithRetry } from '../../database/transactionRetry.js';
import { PersonalAccessToken } from '../entities/personalAccessToken.entity.js';
import {
  AgentPatsRepository,
  type IssueOwnedAgentPatOutcome,
} from './agentPats.repository.js';

@Injectable()
export class TypeOrmAgentPatsRepository extends AgentPatsRepository {
  private readonly logger = new Logger(TypeOrmAgentPatsRepository.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async issueOwnedAgentPat(params: {
    ownerUserId: string;
    agentId: string;
    name: string;
    tokenPrefix: string;
    tokenHash: string;
    verifiedPasswordHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<IssueOwnedAgentPatOutcome> {
    return runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<IssueOwnedAgentPatOutcome> => {
        // 1. Lock the owner row first (deterministic lock order, L11).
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

        // 2. The step-up confirmation ran outside the lock: refuse the write
        //    when the password was changed concurrently.
        if (owner.password !== params.verifiedPasswordHash) {
          return { kind: 'confirmation_stale' };
        }

        // 3. Lock the target agent row (human IDs, foreign agents, and
        //    masked rows all resolve to AGENT_NOT_FOUND — zero cross-owner
        //    leakage).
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
        if (!agent.isActive) {
          return { kind: 'agent_inactive' };
        }

        // 4. Count active PATs on the locked rows before inserting.
        const activeCount = await manager.count(PersonalAccessToken, {
          where: {
            agentUserId: agent.id,
            revokedAt: IsNull(),
            expiresAt: MoreThan(params.now),
          },
        });
        if (activeCount >= PAT_MAX_ACTIVE_PER_AGENT) {
          return { kind: 'active_limit_reached' };
        }

        // 5. Persist only tokenPrefix and the SHA-256 tokenHash.
        const saved = await manager.save(
          PersonalAccessToken,
          manager.create(PersonalAccessToken, {
            agentUserId: agent.id,
            ownerUserId: params.ownerUserId,
            name: params.name,
            tokenPrefix: params.tokenPrefix,
            tokenHash: params.tokenHash,
            expiresAt: params.expiresAt,
            lastUsedAt: null,
            lastUsedIp: null,
            revokedAt: null,
            revokedById: null,
            revokeReason: null,
            createdAt: params.now,
          }),
        );

        return {
          kind: 'created',
          pat: {
            id: saved.id,
            name: saved.name,
            tokenPrefix: saved.tokenPrefix,
            expiresAt: saved.expiresAt,
            createdAt: saved.createdAt,
          },
        };
      },
      {
        maxAttempts: 3,
        onRetry: (attempt) =>
          this.logger.warn(
            `ai_agents.pat_issue_retry attempt=${attempt} ownerId=${params.ownerUserId} agentId=${params.agentId}`,
          ),
      },
    );
  }
}
