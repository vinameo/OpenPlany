import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  AdminAgentPatItemResponse,
  AdminAgentPatSearchResponse,
} from '@repo/contracts';
import { PatTokenIdParam } from '../../aiAgents/aiAgentParams.js';
import { CurrentUserId } from '../../auth/currentUser.decorator.js';
import {
  AdminUsersRead,
  AdminUsersWrite,
} from '../adminUsersAccess.decorator.js';
import { AdminAiAgentPatsService } from './adminAiAgentPats.service.js';
import { AdminAgentPatSearchQueryDto } from './dto/adminAgentPatSearchQuery.dto.js';

/**
 * Instance admin leaked-key incident surface under `/admin/ai-agents/tokens`
 * (design.md §3): lookup by `op_pat_` prefix and passwordless emergency
 * revoke. No route here mints a PAT — admins revoke, they never mint.
 */
@Controller('admin/ai-agents/tokens')
export class AdminAiAgentTokensController {
  constructor(
    private readonly adminAiAgentPatsService: AdminAiAgentPatsService,
  ) {}

  @Get()
  @AdminUsersRead()
  search(
    @Query() query: AdminAgentPatSearchQueryDto,
  ): Promise<AdminAgentPatSearchResponse> {
    return this.adminAiAgentPatsService.search(query);
  }

  /** Passwordless emergency revoke, idempotent `200 OK` (TC14). */
  @Post(':tokenId/revoke')
  @AdminUsersWrite()
  @HttpCode(HttpStatus.OK)
  revoke(
    @CurrentUserId() actorId: string,
    @PatTokenIdParam() tokenId: string,
    @Req() request: Request,
  ): Promise<AdminAgentPatItemResponse> {
    return this.adminAiAgentPatsService.revoke({
      actorId,
      tokenId,
      requestId: request.requestId,
    });
  }
}
