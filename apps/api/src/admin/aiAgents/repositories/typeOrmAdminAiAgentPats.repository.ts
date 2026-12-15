import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  type DataSource,
  type EntityManager,
  In,
  Like,
  type FindOptionsWhere,
} from 'typeorm';
import {
  PAT_ADMIN_SEARCH_LIMIT,
  PAT_TOKEN_PREFIX_LENGTH,
  type AdminAgentPatItemResponse,
} from '@repo/contracts';
import { User } from '../../../auth/entities/user.entity.js';
import { escapeLikeWildcards } from '../../../database/findOperators.js';
import { runTransactionWithRetry } from '../../../database/transactionRetry.js';
import { PersonalAccessToken } from '../../../aiAgents/entities/personalAccessToken.entity.js';
import { PatRedisShieldService } from '../../../aiAgents/patRedisShield.service.js';
import { isActiveInstanceAdmin } from '../../repositories/adminUsersRepository.js';
import {
  AdminAiAgentPatsRepository,
  type RevokeAdminAgentPatOutcome,
} from './adminAiAgentPats.repository.js';

@Injectable()
export class TypeOrmAdminAiAgentPatsRepository extends AdminAiAgentPatsRepository {
  private readonly logger = new Logger(TypeOrmAdminAiAgentPatsRepository.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly patShield: PatRedisShieldService,
  ) {
    super();
  }

  async searchByPrefix(prefix: string): Promise<AdminAgentPatItemResponse[]> {
    const manager = this.dataSource.manager;

    // Exact equality for full 15-char prefixes; a wildcard-escaped LIKE for
    // 10..14-char prefixes — `_` never expands into a single-character
    // wildcard (A3).
    const where: FindOptionsWhere<PersonalAccessToken> =
      prefix.length === PAT_TOKEN_PREFIX_LENGTH
        ? { tokenPrefix: prefix }
        : { tokenPrefix: Like(`${escapeLikeWildcards(prefix)}%`) };

    const pats = await manager.find(PersonalAccessToken, {
      where,
      order: { createdAt: 'DESC', id: 'DESC' },
      take: PAT_ADMIN_SEARCH_LIMIT,
    });
    if (pats.length === 0) return [];
    return this.mapWithSponsors(manager, pats);
  }

  async revokeByAdmin(params: {
    actorId: string;
    tokenId: string;
    now: Date;
  }): Promise<RevokeAdminAgentPatOutcome> {
    let evictionTarget: {
      patId: string;
      tokenHash: string;
      agentUserId: string;
      ownerUserId: string;
    } | null = null;
    const outcome = await runTransactionWithRetry(
      this.dataSource,
      async (manager): Promise<RevokeAdminAgentPatOutcome> => {
        // 1. Re-check the instance-admin role on the locked actor row: the
        //    HTTP guard's read may be stale (decide on locked rows).
        const actor = await manager.findOne(User, {
          where: { id: params.actorId },
          lock: { mode: 'for_no_key_update' },
        });
        if (!actor || !isActiveInstanceAdmin(actor)) {
          return { kind: 'actor_forbidden' };
        }

        // 2. Decide on the locked PAT row: the first call stamps
        //    `admin_emergency`; repeated calls keep the original
        //    attribution (idempotent, first write wins).
        const pat = await manager.findOne(PersonalAccessToken, {
          where: { id: params.tokenId },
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
              revokedById: params.actorId,
              revokeReason: 'admin_emergency',
            },
          );
          pat.revokedAt = params.now;
          pat.revokedById = params.actorId;
          pat.revokeReason = 'admin_emergency';
        }

        evictionTarget = {
          patId: pat.id,
          tokenHash: pat.tokenHash,
          agentUserId: pat.agentUserId,
          ownerUserId: pat.ownerUserId,
        };

        const items = await this.mapWithSponsors(manager, [pat]);
        const item = items[0];
        if (!item) {
          // The sponsoring rows vanished inside the transaction — nothing
          // attributable remains to report.
          return { kind: 'pat_not_found' };
        }
        return { kind: 'ok', pat: item };
      },
      {
        maxAttempts: 3,
        onRetry: (attempt) =>
          this.logger.warn(
            `admin.ai_agents.pat_revoke_retry attempt=${attempt} actorId=${params.actorId} patId=${params.tokenId}`,
          ),
      },
    );
    if (outcome.kind === 'ok' && evictionTarget !== null) {
      await this.patShield.evictPat(evictionTarget);
    }
    return outcome;
  }

  /**
   * Joins each PAT row with its agent handle and sponsoring owner. Masked
   * (deleted) agent identities are skipped; a masked owner keeps the row
   * with `email: null`, matching every other sponsor summary (S7).
   */
  private async mapWithSponsors(
    manager: EntityManager,
    pats: readonly PersonalAccessToken[],
  ): Promise<AdminAgentPatItemResponse[]> {
    const userIds = Array.from(
      new Set(pats.flatMap((p) => [p.agentUserId, p.ownerUserId])),
    );
    const users = await manager.find(User, { where: { id: In(userIds) } });
    const userById = new Map(users.map((u) => [u.id, u]));

    const items: AdminAgentPatItemResponse[] = [];
    for (const pat of pats) {
      const agent = userById.get(pat.agentUserId);
      const owner = userById.get(pat.ownerUserId);
      if (!agent || !owner || agent.maskedAt !== null) continue;

      items.push({
        id: pat.id,
        name: pat.name,
        tokenPrefix: pat.tokenPrefix,
        handle: agent.username,
        owner: {
          id: owner.id,
          displayName: owner.displayName ?? '',
          email: owner.maskedAt === null ? owner.email : null,
          avatarUrl: owner.avatar,
          isActive: owner.isActive,
        },
        expiresAt: pat.expiresAt.toISOString(),
        lastUsedAt: pat.lastUsedAt ? pat.lastUsedAt.toISOString() : null,
        lastUsedIp: pat.lastUsedIp,
        revokedAt: pat.revokedAt ? pat.revokedAt.toISOString() : null,
        revokeReason: pat.revokeReason,
        createdAt: pat.createdAt.toISOString(),
      });
    }
    return items;
  }
}
