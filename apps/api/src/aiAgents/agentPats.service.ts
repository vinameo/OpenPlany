import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  PAT_MAX_ACTIVE_PER_AGENT,
  type AgentPatCreatedResponse,
  type AgentPatItemResponse,
  type AgentPatListResponse,
} from '@repo/contracts';
import { Clock } from '../auth/clock.js';
import { PasswordConfirmation } from '../auth/passwordConfirmation.js';
import { ApiException } from '../common/apiException.js';
import { mintAgentPatSecret } from './agentPatSecrets.js';
import type { CreateAgentPatDto } from './dto/createAgentPat.dto.js';
import { AgentPatsRepository } from './repositories/agentPats.repository.js';
import { PAT_ISSUE_REAUTH_CONFIRMATION } from './tokens.js';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AgentPatsService {
  private readonly logger = new Logger(AgentPatsService.name);

  constructor(
    private readonly repository: AgentPatsRepository,
    @Inject(PAT_ISSUE_REAUTH_CONFIRMATION)
    private readonly confirmation: PasswordConfirmation,
    private readonly clock: Clock,
  ) {}

  /**
   * `POST /users/me/ai-agents/:agentId/tokens`: verifies the step-up
   * password outside the DB lock (S8), then lets the repository mint the row
   * under locked owner/agent rows and reveals `rawToken` exactly once.
   * Logs carry only actorId, agentId, patId, and tokenPrefix (S7).
   */
  async issueForOwnedAgent(params: {
    actorId: string;
    agentId: string;
    dto: CreateAgentPatDto;
    requestId: string;
  }): Promise<AgentPatCreatedResponse> {
    const confirmation = await this.confirmation.confirm(
      params.actorId,
      params.dto.currentPassword,
      params.requestId,
    );
    if (confirmation.status !== 'ok') {
      // 'no-user' — and 'not-signed-in', which needs an option we never pass.
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
        key: 'errors:http.unauthenticated',
      });
    }

    const now = this.clock.now();
    const expiresAt = new Date(
      now.getTime() + params.dto.expiresInDays * DAY_MS,
    );
    const secret = mintAgentPatSecret();

    const result = await this.repository.issueOwnedAgentPat({
      ownerUserId: params.actorId,
      agentId: params.agentId,
      name: params.dto.name,
      tokenPrefix: secret.tokenPrefix,
      tokenHash: secret.tokenHash,
      verifiedPasswordHash: confirmation.verifiedHash,
      expiresAt,
      now,
    });

    switch (result.kind) {
      case 'owner_inactive':
        throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
          key: 'errors:http.unauthenticated',
        });
      case 'owner_is_bot':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'aiAgent:errors.botCannotManageAgents',
        });
      case 'confirmation_stale':
        this.logger.warn(
          `ai_agents.pat_issue.refused reason=hash_changed actorId=${params.actorId} agentId=${params.agentId} requestId=${params.requestId}`,
        );
        throw new ApiException(
          HttpStatus.CONFLICT,
          'PASSWORD_CHANGED_ELSEWHERE',
          { key: 'users:errors.passwordChangedElsewhere' },
        );
      case 'agent_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND', {
          key: 'aiAgent:errors.notFound',
        });
      case 'agent_inactive':
        throw new ApiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'AGENT_INACTIVE',
          { key: 'agentPat:errors.agentInactive' },
        );
      case 'active_limit_reached':
        throw new ApiException(
          HttpStatus.CONFLICT,
          'PAT_ACTIVE_LIMIT_REACHED',
          {
            key: 'agentPat:errors.activeLimitReached',
            params: { max: PAT_MAX_ACTIVE_PER_AGENT },
          },
        );
      case 'created':
        this.logger.log(
          `ai_agents.pat_created actorId=${params.actorId} agentId=${params.agentId} patId=${result.pat.id} tokenPrefix=${result.pat.tokenPrefix} requestId=${params.requestId}`,
        );
        return {
          id: result.pat.id,
          name: result.pat.name,
          tokenPrefix: result.pat.tokenPrefix,
          rawToken: secret.rawToken,
          expiresAt: result.pat.expiresAt.toISOString(),
          createdAt: result.pat.createdAt.toISOString(),
        };
    }
  }

  /**
   * `GET /users/me/ai-agents/:agentId/tokens`: metadata only — `rawToken`
   * and `tokenHash` never leave the repository (Q1).
   */
  async listOwnedAgentPats(params: {
    actorId: string;
    agentId: string;
  }): Promise<AgentPatListResponse> {
    const result = await this.repository.listOwnedAgentPats({
      ownerUserId: params.actorId,
      agentId: params.agentId,
      now: this.clock.now(),
    });

    switch (result.kind) {
      case 'owner_inactive':
        throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
          key: 'errors:http.unauthenticated',
        });
      case 'owner_is_bot':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'aiAgent:errors.botCannotManageAgents',
        });
      case 'agent_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND', {
          key: 'aiAgent:errors.notFound',
        });
      case 'ok':
        return { items: result.items };
    }
  }

  /**
   * `POST /users/me/ai-agents/:agentId/tokens/:tokenId/revoke`: one click,
   * no `currentPassword` (design.md §3) — the first call stamps the row and
   * repeated calls answer `200 OK` again (idempotent). Logs carry only
   * actorId, agentId, patId, and tokenPrefix (S7).
   */
  async revokeOwnedAgentPat(params: {
    actorId: string;
    agentId: string;
    tokenId: string;
    requestId: string;
  }): Promise<AgentPatItemResponse> {
    const result = await this.repository.revokeOwnedAgentPat({
      ownerUserId: params.actorId,
      agentId: params.agentId,
      tokenId: params.tokenId,
      now: this.clock.now(),
    });

    switch (result.kind) {
      case 'owner_inactive':
        throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
          key: 'errors:http.unauthenticated',
        });
      case 'owner_is_bot':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'aiAgent:errors.botCannotManageAgents',
        });
      case 'agent_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND', {
          key: 'aiAgent:errors.notFound',
        });
      case 'pat_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'PAT_NOT_FOUND', {
          key: 'agentPat:errors.patNotFound',
        });
      case 'ok':
        this.logger.log(
          `ai_agents.pat_revoked actorId=${params.actorId} agentId=${params.agentId} patId=${result.pat.id} tokenPrefix=${result.pat.tokenPrefix} requestId=${params.requestId}`,
        );
        return result.pat;
    }
  }
}
