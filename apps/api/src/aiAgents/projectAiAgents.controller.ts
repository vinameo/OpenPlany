import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  ProjectAiAgentItemResponse,
  ProjectAiAgentListResponse,
} from '@repo/contracts';
import { CurrentUserId } from '../auth/currentUser.decorator.js';
import { AllowAgentPat } from '../auth/allowAgentPat.decorator.js';
import { SessionGuard } from '../auth/guards/sessionGuard.js';
import {
  CurrentProject,
  ProjectRead,
  ProjectWrite,
} from '../projects/access/projectAccess.decorator.js';
import { PROJECT_ROUTE_PARAM } from '../projects/access/projectAccessGuard.js';
import type { AccessibleProject } from '../projects/access/projectAccessResolver.js';
import { CurrentWorkspace } from '../workspaces/currentWorkspace.decorator.js';
import type { MemberWorkspace } from '../workspaces/repositories/workspaces.repository.js';
import { AiAgentIdParam } from './aiAgentParams.js';
import { AiAgentsService } from './aiAgents.service.js';
import { PROJECT_AI_AGENT_WRITE_LIMIT } from './tokens.js';

@Controller('workspaces/:slug')
@UseGuards(SessionGuard)
export class ProjectAiAgentsController {
  constructor(private readonly aiAgentsService: AiAgentsService) {}

  @Get(`projects/:${PROJECT_ROUTE_PARAM}/ai-agents`)
  @AllowAgentPat()
  @ProjectRead('project.members.view')
  list(
    @CurrentWorkspace() ws: MemberWorkspace,
    @CurrentProject() project: AccessibleProject,
  ): Promise<ProjectAiAgentListResponse> {
    return this.aiAgentsService.listForProject(ws, project);
  }

  @Post(`projects/:${PROJECT_ROUTE_PARAM}/ai-agents/:agentId/block`)
  @ProjectWrite('project.members.manage', {
    writeLimit: PROJECT_AI_AGENT_WRITE_LIMIT,
  })
  @HttpCode(HttpStatus.OK)
  block(
    @CurrentWorkspace() ws: MemberWorkspace,
    @CurrentProject() project: AccessibleProject,
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @Req() request: Request,
  ): Promise<ProjectAiAgentItemResponse> {
    return this.aiAgentsService.setProjectBlock(
      ws,
      project,
      actorId,
      agentId,
      true,
      request.requestId,
    );
  }

  @Delete(`projects/:${PROJECT_ROUTE_PARAM}/ai-agents/:agentId/block`)
  @ProjectWrite('project.members.manage', {
    writeLimit: PROJECT_AI_AGENT_WRITE_LIMIT,
  })
  @HttpCode(HttpStatus.OK)
  unblock(
    @CurrentWorkspace() ws: MemberWorkspace,
    @CurrentProject() project: AccessibleProject,
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @Req() request: Request,
  ): Promise<ProjectAiAgentItemResponse> {
    return this.aiAgentsService.setProjectBlock(
      ws,
      project,
      actorId,
      agentId,
      false,
      request.requestId,
    );
  }
}
