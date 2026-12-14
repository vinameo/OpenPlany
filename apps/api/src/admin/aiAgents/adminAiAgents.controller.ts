import { Body, Controller, Get, Patch, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type {
  AdminAiAgentListResponse,
  AdminAiAgentResponse,
} from '@repo/contracts';
import { AiAgentIdParam } from '../../aiAgents/aiAgentParams.js';
import { CurrentUserId } from '../../auth/currentUser.decorator.js';
import {
  AdminUsersRead,
  AdminUsersWrite,
} from '../adminUsersAccess.decorator.js';
import { AdminAiAgentsService } from './adminAiAgents.service.js';
import { ListAdminAiAgentsQueryDto } from './dto/listAdminAiAgentsQuery.dto.js';
import { UpdateAdminAiAgentStatusDto } from './dto/updateAdminAiAgentStatus.dto.js';

@Controller('admin/ai-agents')
export class AdminAiAgentsController {
  constructor(private readonly adminAiAgentsService: AdminAiAgentsService) {}

  @Get()
  @AdminUsersRead()
  list(
    @Query() query: ListAdminAiAgentsQueryDto,
  ): Promise<AdminAiAgentListResponse> {
    return this.adminAiAgentsService.list(query);
  }

  @Patch(':agentId/status')
  @AdminUsersWrite()
  updateStatus(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @Body() dto: UpdateAdminAiAgentStatusDto,
    @Req() request: Request,
  ): Promise<AdminAiAgentResponse> {
    return this.adminAiAgentsService.updateStatus(
      actorId,
      agentId,
      dto,
      request.requestId,
    );
  }
}
