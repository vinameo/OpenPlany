import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  AgentPatCreatedResponse,
  AgentPatItemResponse,
  AgentPatListResponse,
} from '@repo/contracts';
import { CurrentUserId } from '../auth/currentUser.decorator.js';
import { SessionGuard } from '../auth/guards/sessionGuard.js';
import { AiAgentIdParam, PatTokenIdParam } from './aiAgentParams.js';
import { AgentPatsService } from './agentPats.service.js';
import { CreateAgentPatDto } from './dto/createAgentPat.dto.js';
import { MyAiAgentsWriteRateLimitGuard } from './myAiAgentsWriteRateLimitGuard.js';
import { PatIssueRateLimitGuard } from './patIssueRateLimitGuard.js';

/**
 * Owner PAT lifecycle under `/users/me/ai-agents/:agentId/tokens`. Minting
 * requires step-up Re-authentication; listing and revocation (T03) stay
 * passwordless.
 */
@Controller('users/me/ai-agents/:agentId/tokens')
@UseGuards(SessionGuard)
export class MyAiAgentTokensController {
  constructor(private readonly agentPatsService: AgentPatsService) {}

  @Get()
  list(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
  ): Promise<AgentPatListResponse> {
    return this.agentPatsService.listOwnedAgentPats({ actorId, agentId });
  }

  @Post()
  @UseGuards(PatIssueRateLimitGuard)
  @HttpCode(HttpStatus.CREATED)
  issue(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @Body() dto: CreateAgentPatDto,
    @Req() request: Request,
  ): Promise<AgentPatCreatedResponse> {
    return this.agentPatsService.issueForOwnedAgent({
      actorId,
      agentId,
      dto,
      requestId: request.requestId,
    });
  }

  /** Passwordless 1-click soft-revocation, idempotent `200 OK` (TC12). */
  @Post(':tokenId/revoke')
  @UseGuards(MyAiAgentsWriteRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  revoke(
    @CurrentUserId() actorId: string,
    @AiAgentIdParam() agentId: string,
    @PatTokenIdParam() tokenId: string,
    @Req() request: Request,
  ): Promise<AgentPatItemResponse> {
    return this.agentPatsService.revokeOwnedAgentPat({
      actorId,
      agentId,
      tokenId,
      requestId: request.requestId,
    });
  }
}
