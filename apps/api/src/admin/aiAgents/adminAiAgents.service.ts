import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type {
  AdminAiAgentListResponse,
  AdminAiAgentResponse,
} from '@repo/contracts';
import { Clock } from '../../auth/clock.js';
import { ApiException } from '../../common/apiException.js';
import type { ListAdminAiAgentsQueryDto } from './dto/listAdminAiAgentsQuery.dto.js';
import type { UpdateAdminAiAgentStatusDto } from './dto/updateAdminAiAgentStatus.dto.js';
import { AdminAiAgentsRepository } from './repositories/adminAiAgents.repository.js';

@Injectable()
export class AdminAiAgentsService {
  private readonly logger = new Logger(AdminAiAgentsService.name);

  constructor(
    private readonly repository: AdminAiAgentsRepository,
    private readonly clock: Clock,
  ) {}

  list(query: ListAdminAiAgentsQueryDto): Promise<AdminAiAgentListResponse> {
    return this.repository.list(query, this.clock.now());
  }

  async updateStatus(
    actorId: string,
    agentId: string,
    dto: UpdateAdminAiAgentStatusDto,
    requestId = '',
  ): Promise<AdminAiAgentResponse> {
    const result = await this.repository.updateStatus({
      actorId,
      agentId,
      isActive: dto.isActive,
      now: this.clock.now(),
    });

    switch (result.kind) {
      case 'actor_forbidden':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'admin:errors.cannotManageUsers',
        });
      case 'agent_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND', {
          key: 'aiAgent:errors.notFound',
        });
      case 'ok':
        this.logger.log(
          `admin.ai_agents.status_updated actorId=${actorId} agentId=${agentId} isActive=${String(dto.isActive)} requestId=${requestId}`,
        );
        return result.agent;
    }
  }
}
