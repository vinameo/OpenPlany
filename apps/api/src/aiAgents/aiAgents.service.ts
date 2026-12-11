import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  MAX_AI_AGENTS_PER_OWNER,
  type MyAiAgentListResponse,
  type MyAiAgentResponse,
} from '@repo/contracts';
import { Clock } from '../auth/clock.js';
import { ApiException } from '../common/apiException.js';
import {
  assertValidCreateAiAgentHandle,
  type CreateAiAgentDto,
} from './dto/createAiAgent.dto.js';
import type { UpdateAiAgentDto } from './dto/updateAiAgent.dto.js';
import { AiAgentsRepository } from './repositories/aiAgents.repository.js';

@Injectable()
export class AiAgentsService {
  private readonly logger = new Logger(AiAgentsService.name);

  constructor(
    private readonly repository: AiAgentsRepository,
    private readonly clock: Clock,
  ) {}

  async listMine(actorId: string): Promise<MyAiAgentListResponse> {
    const result = await this.repository.listOwnedAgents(actorId);
    if (result.kind === 'owner_inactive') {
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
        key: 'errors:http.unauthenticated',
      });
    }
    if (result.kind === 'owner_is_bot') {
      throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
        key: 'aiAgent:errors.botCannotManageAgents',
      });
    }
    return {
      items: result.items,
      maxQuota: MAX_AI_AGENTS_PER_OWNER,
    };
  }

  async createMine(
    actorId: string,
    dto: CreateAiAgentDto,
    requestId = '',
  ): Promise<MyAiAgentResponse> {
    const handle = assertValidCreateAiAgentHandle(dto.handle);

    const result = await this.repository.createOwnedAgent({
      ownerUserId: actorId,
      handle,
      displayName: dto.displayName,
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
      case 'quota_exceeded':
        throw new ApiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'AGENT_QUOTA_EXCEEDED',
          {
            key: 'aiAgent:errors.quotaExceeded',
            params: { max: MAX_AI_AGENTS_PER_OWNER },
          },
        );
      case 'handle_taken':
        throw new ApiException(
          HttpStatus.CONFLICT,
          'AGENT_HANDLE_TAKEN',
          { key: 'aiAgent:errors.handleTaken' },
          {
            fields: {
              handle: { key: 'aiAgent:errors.handleTaken' },
            },
          },
        );
      case 'created':
        this.logger.log(
          `ai_agents.created actorId=${actorId} agentId=${result.agent.id} handle=${result.agent.handle} requestId=${requestId}`,
        );
        return result.agent;
    }
  }

  async updateMine(
    actorId: string,
    agentId: string,
    dto: UpdateAiAgentDto,
    requestId = '',
  ): Promise<MyAiAgentResponse> {
    if (dto.displayName === undefined && dto.isActive === undefined) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', {
        key: 'errors:nothingToUpdate',
      });
    }

    const result = await this.repository.updateOwnedAgent({
      ownerUserId: actorId,
      agentId,
      displayName: dto.displayName,
      isActive: dto.isActive,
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
      case 'not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND', {
          key: 'aiAgent:errors.notFound',
        });
      case 'updated':
        this.logger.log(
          `ai_agents.updated actorId=${actorId} agentId=${result.agent.id} isActive=${String(result.agent.isActive)} requestId=${requestId}`,
        );
        return result.agent;
    }
  }
}
