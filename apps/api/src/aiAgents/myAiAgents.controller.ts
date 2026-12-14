import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  AgentProjectScopeItemResponse,
  AgentProjectScopesResponse,
  MyAiAgentListResponse,
  MyAiAgentResponse,
} from '@repo/contracts';
import { CurrentUserId } from '../auth/currentUser.decorator.js';
import { SessionGuard } from '../auth/guards/sessionGuard.js';
import { AiAgentIdParam, ScopeProjectIdParam } from './aiAgentParams.js';
import { AiAgentsService } from './aiAgents.service.js';
import { CreateAiAgentDto } from './dto/createAiAgent.dto.js';
import { UpdateAiAgentDto } from './dto/updateAiAgent.dto.js';
import { UpsertAgentProjectScopeDto } from './dto/upsertAgentProjectScope.dto.js';
import { MyAiAgentsWriteRateLimitGuard } from './myAiAgentsWriteRateLimitGuard.js';

@Controller('users/me/ai-agents')
@UseGuards(SessionGuard)
export class MyAiAgentsController {
  constructor(private readonly aiAgentsService: AiAgentsService) {}

  @Get()
  listMine(@CurrentUserId() actorId: string): Promise<MyAiAgentListResponse> {
    return this.aiAgentsService.listMine(actorId);
  }

  @Post()
  @UseGuards(MyAiAgentsWriteRateLimitGuard)
  @HttpCode(HttpStatus.CREATED)
  createMine(
    @CurrentUserId() actorId: string,
    @Body() dto: CreateAiAgentDto,
    @Req() request: Request,
  ): Promise<MyAiAgentResponse> {
    return this.aiAgentsService.createMine(actorId, dto, request.requestId);
  }

  @Patch(':agentId')
  @UseGuards(MyAiAgentsWriteRateLimitGuard)
  updateMine(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @Body() dto: UpdateAiAgentDto,
    @Req() request: Request,
  ): Promise<MyAiAgentResponse> {
    return this.aiAgentsService.updateMine(
      actorId,
      agentId,
      dto,
      request.requestId,
    );
  }

  @Get(':agentId/project-scopes')
  listProjectScopes(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
  ): Promise<AgentProjectScopesResponse> {
    return this.aiAgentsService.listProjectScopes(actorId, agentId);
  }

  @Put(':agentId/project-scopes/:projectId')
  @UseGuards(MyAiAgentsWriteRateLimitGuard)
  upsertProjectScope(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @ScopeProjectIdParam() projectId: string,
    @Body() dto: UpsertAgentProjectScopeDto,
    @Req() request: Request,
  ): Promise<AgentProjectScopeItemResponse> {
    return this.aiAgentsService.upsertProjectScope(
      actorId,
      agentId,
      projectId,
      dto,
      request.requestId,
    );
  }

  @Delete(':agentId/project-scopes/:projectId')
  @UseGuards(MyAiAgentsWriteRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  disableProjectScope(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @ScopeProjectIdParam() projectId: string,
    @Req() request: Request,
  ): Promise<AgentProjectScopeItemResponse> {
    return this.aiAgentsService.disableProjectScope(
      actorId,
      agentId,
      projectId,
      request.requestId,
    );
  }
}
