import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  MyAiAgentListResponse,
  MyAiAgentResponse,
} from '@repo/contracts';
import { CurrentUserId } from '../auth/currentUser.decorator.js';
import { SessionGuard } from '../auth/guards/sessionGuard.js';
import { AiAgentIdParam } from './aiAgentParams.js';
import { AiAgentsService } from './aiAgents.service.js';
import { CreateAiAgentDto } from './dto/createAiAgent.dto.js';
import { UpdateAiAgentDto } from './dto/updateAiAgent.dto.js';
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
}
