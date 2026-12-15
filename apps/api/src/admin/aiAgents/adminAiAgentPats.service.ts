import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  isValidPatAdminSearchPrefix,
  PAT_ADMIN_SEARCH_PREFIX_MIN,
  type AdminAgentPatItemResponse,
  type AdminAgentPatSearchResponse,
} from '@repo/contracts';
import { Clock } from '../../auth/clock.js';
import { ApiException } from '../../common/apiException.js';
import type { AdminAgentPatSearchQueryDto } from './dto/adminAgentPatSearchQuery.dto.js';
import {
  AdminAiAgentPatsRepository,
  type RevokeAdminAgentPatOutcome,
} from './repositories/adminAiAgentPats.repository.js';

@Injectable()
export class AdminAiAgentPatsService {
  private readonly logger = new Logger(AdminAiAgentPatsService.name);

  constructor(
    private readonly repository: AdminAiAgentPatsRepository,
    private readonly clock: Clock,
  ) {}

  /**
   * `GET /admin/ai-agents/tokens?prefix=...`: a well-formed `op_pat_`
   * prefix of `10..15` chars (TC15) — anything shorter or malformed answers
   * `400 PAT_PREFIX_QUERY_TOO_SHORT`.
   */
  async search(
    query: AdminAgentPatSearchQueryDto,
  ): Promise<AdminAgentPatSearchResponse> {
    if (!isValidPatAdminSearchPrefix(query.prefix)) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'PAT_PREFIX_QUERY_TOO_SHORT',
        {
          key: 'agentPat:errors.prefixQueryTooShort',
          params: { min: PAT_ADMIN_SEARCH_PREFIX_MIN },
        },
        {
          fields: {
            prefix: {
              key: 'agentPat:errors.prefixQueryTooShort',
              params: { min: PAT_ADMIN_SEARCH_PREFIX_MIN },
            },
          },
        },
      );
    }
    const items = await this.repository.searchByPrefix(query.prefix);
    return { items };
  }

  /**
   * `POST /admin/ai-agents/tokens/:tokenId/revoke`: passwordless emergency
   * soft-revocation (`revokeReason = 'admin_emergency'`, TC14). Logs carry
   * only actorId, patId, and tokenPrefix (S7).
   */
  async revoke(params: {
    actorId: string;
    tokenId: string;
    requestId: string;
  }): Promise<AdminAgentPatItemResponse> {
    const result: RevokeAdminAgentPatOutcome =
      await this.repository.revokeByAdmin({
        actorId: params.actorId,
        tokenId: params.tokenId,
        now: this.clock.now(),
      });

    switch (result.kind) {
      case 'actor_forbidden':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'admin:errors.cannotManageUsers',
        });
      case 'pat_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'PAT_NOT_FOUND', {
          key: 'agentPat:errors.patNotFound',
        });
      case 'ok':
        this.logger.log(
          `admin.ai_agents.pat_emergency_revoked actorId=${params.actorId} patId=${result.pat.id} tokenPrefix=${result.pat.tokenPrefix} requestId=${params.requestId}`,
        );
        return result.pat;
    }
  }
}
