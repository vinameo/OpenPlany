import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, IsNull, MoreThan } from 'typeorm';
import {
  PAT_MAX_ACTIVE_PER_AGENT,
  type AgentPatItemResponse,
} from '@repo/contracts';
import { User } from '../../auth/entities/user.entity.js';
import { runTransactionWithRetry } from '../../database/transactionRetry.js';
import { PersonalAccessToken } from '../entities/personalAccessToken.entity.js';
import { PatRedisShieldService } from '../patRedisShield.service.js';
import {
  AgentPatsRepository,
  type IssueOwnedAgentPatOutcome,
  type ListOwnedAgentPatsOutcome,
  type RevokeOwnedAgentPatOutcome,
} from './agentPats.repository.js';

/** Owner listing bound: the newest rows first, archived ones included. */
const OWNER_PAT_LIST_LIMIT = 100;

/** Maps a stored PAT row to its response shape — no secret ever leaks. */
function toAgentPatItemResponse(
  pat: PersonalAccessToken,
): AgentPatItemResponse {
  return {
    id: pat.id,
    name: pat.name,
    tokenPrefix: pat.tokenPrefix,
    expiresAt: pat.expiresAt.toISOString(),
    lastUsedAt: pat.lastUsedAt ? pat.lastUsedAt.toISOString() : null,
    lastUsedIp: pat.lastUsedIp,
    revokedAt: pat.revokedAt ? pat.revokedAt.toISOString() : null,
    revokeReason: pat.revokeReason,
    createdAt: pat.createdAt.toISOString(),
  };
}

@Injectable()
export class TypeOrmAgentPatsRepository extends AgentPatsRepository {
  private readonly logger = new Logger(TypeOrmAgentPatsRepository.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly patShield: PatRedisShieldService,
  ) {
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

  async listOwnedAgentPats(params: {
    ownerUserId: string;
    agentId: string;
    now: Date;
  }): Promise<ListOwnedAgentPatsOutcome> {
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

    // Human IDs, foreign agents, and masked rows all resolve to
    // AGENT_NOT_FOUND — zero cross-owner leakage (PS8).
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

    const pats = await manager.find(PersonalAccessToken, {
      where: { agentUserId: agent.id },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: OWNER_PAT_LIST_LIMIT,
    });
    return { kind: 'ok', items: pats.map(toAgentPatItemResponse) };
  }

  async revokeOwnedAgentPat(params: {
    ownerUserId: string;
    agentId: string;
    tokenId: string;
    now: Date;
  }): Promise<RevokeOwnedAgentPatOutcome> {
    let evictionTarget: {
      patId: string;
      tokenHash: string;
      agentUserId: string;
      ownerUserId: string;
    } | null = null;
    const outcome = await runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<RevokeOwnedAgentPatOutcome> => {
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

        // 2. Lock the agent row: human IDs, foreign agents, and masked rows
        //    all resolve to AGENT_NOT_FOUND — zero cross-owner leakage.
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

        // 3. Decide on the locked PAT row: the first call stamps the
        //    revocation; repeated calls return the row untouched so the
        //    original attribution survives (idempotent, first write wins).
        const pat = await manager.findOne(PersonalAccessToken, {
          where: { id: params.tokenId, agentUserId: agent.id },
          lock: { mode: 'for_no_key_update' },
        });
        if (!pat) {
          return { kind: 'pat_not_found' };
        }

        if (pat.revokedAt === null) {
          await manager.update(
            PersonalAccessToken,
            { id: pat.id },
            {
              revokedAt: params.now,
              revokedById: params.ownerUserId,
              revokeReason: 'owner_revoked',
            },
          );
          pat.revokedAt = params.now;
          pat.revokedById = params.ownerUserId;
          pat.revokeReason = 'owner_revoked';
        }

        evictionTarget = {
          patId: pat.id,
          tokenHash: pat.tokenHash,
          agentUserId: pat.agentUserId,
          ownerUserId: pat.ownerUserId,
        };

        return { kind: 'ok', pat: toAgentPatItemResponse(pat) };
      },
      {
        maxAttempts: 3,
        onRetry: (attempt) =>
          this.logger.warn(
            `ai_agents.pat_revoke_retry attempt=${attempt} ownerId=${params.ownerUserId} agentId=${params.agentId} patId=${params.tokenId}`,
          ),
      },
    );
    if (outcome.kind === 'ok' && evictionTarget !== null) {
      await this.patShield.evictPat(evictionTarget);
    }
    return outcome;
  }
}
