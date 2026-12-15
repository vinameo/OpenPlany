import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AgentPatCreatedResponse } from '@repo/contracts';
import { CurrentUserId } from '../auth/currentUser.decorator.js';
import { SessionGuard } from '../auth/guards/sessionGuard.js';
import { AiAgentIdParam } from './aiAgentParams.js';
import { AgentPatsService } from './agentPats.service.js';
import { CreateAgentPatDto } from './dto/createAgentPat.dto.js';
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
}
