import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  lowerProjectRole,
  MAX_AI_AGENTS_PER_OWNER,
  type AgentProjectScopeItemResponse,
  type AgentProjectScopesResponse,
  type MyAiAgentListResponse,
  type MyAiAgentResponse,
  type ProjectAiAgentItemResponse,
  type ProjectAiAgentListResponse,
} from '@repo/contracts';
import { Clock } from '../auth/clock.js';
import { ApiException } from '../common/apiException.js';
import {
  ProjectAccessResolver,
  type AccessibleProject,
} from '../projects/access/projectAccessResolver.js';
import type { MemberWorkspace } from '../workspaces/repositories/workspaces.repository.js';
import {
  assertValidCreateAiAgentHandle,
  type CreateAiAgentDto,
} from './dto/createAiAgent.dto.js';
import type { UpdateAiAgentDto } from './dto/updateAiAgent.dto.js';
import type { UpsertAgentProjectScopeDto } from './dto/upsertAgentProjectScope.dto.js';
import { AiAgentsRepository } from './repositories/aiAgents.repository.js';
import {
  revokeAgentScopesForOwner,
  type RevokeAgentScopesOptions,
} from './revokeAgentScopes.js';

@Injectable()
export class AiAgentsService {
  private readonly logger = new Logger(AiAgentsService.name);

  constructor(
    private readonly repository: AiAgentsRepository,
    private readonly projectAccessResolver: ProjectAccessResolver,
    private readonly clock: Clock,
  ) {}

  async listMine(actorId: string): Promise<MyAiAgentListResponse> {
    const result = await this.repository.listOwnedAgents(
      actorId,
      this.clock.now(),
    );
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
      case 'admin_deactivated':
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'AGENT_DEACTIVATED_BY_ADMIN',
          { key: 'aiAgent:errors.deactivatedByAdmin' },
        );
      case 'updated':
        this.logger.log(
          `ai_agents.updated actorId=${actorId} agentId=${result.agent.id} isActive=${String(result.agent.isActive)} requestId=${requestId}`,
        );
        return result.agent;
    }
  }

  async listProjectScopes(
    actorId: string,
    agentId: string,
  ): Promise<AgentProjectScopesResponse> {
    const ctx = await this.repository.loadOwnedAgentScopeContext({
      ownerUserId: actorId,
      agentId,
    });

    if (ctx.kind === 'owner_inactive') {
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
        key: 'errors:http.unauthenticated',
      });
    }
    if (ctx.kind === 'owner_is_bot') {
      throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
        key: 'aiAgent:errors.botCannotManageAgents',
      });
    }
    if (ctx.kind === 'agent_not_found') {
      throw new ApiException(HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND', {
        key: 'aiAgent:errors.notFound',
      });
    }

    const items: AgentProjectScopeItemResponse[] = [];
    for (const ws of ctx.workspaces) {
      const accessible = await this.projectAccessResolver.forWorkspace({
        workspaceId: ws.workspaceId,
        userId: actorId,
        workspaceRole: ws.workspaceRole,
      });

      for (const entry of accessible.projects) {
        const stored = ctx.scopesByProjectId.get(entry.project.id);
        const ownerEffectiveRole = entry.access.role;
        const isUnblockedEnabled = Boolean(
          stored && stored.isEnabled && stored.blockedAt === null,
        );
        items.push({
          projectId: entry.project.id,
          projectIdentifier: entry.project.identifier,
          projectName: entry.project.name,
          workspaceId: ws.workspaceId,
          workspaceSlug: ws.workspaceSlug,
          workspaceName: ws.workspaceName,
          ownerEffectiveRole,
          isEnabled: isUnblockedEnabled,
          scopedRole: stored?.scopedRole ?? null,
          effectiveRole:
            isUnblockedEnabled && stored
              ? lowerProjectRole(ownerEffectiveRole, stored.scopedRole)
              : null,
          blockedAt: stored?.blockedAt ? stored.blockedAt.toISOString() : null,
        });
      }
    }

    return { items };
  }

  async upsertProjectScope(
    actorId: string,
    agentId: string,
    projectId: string,
    dto: UpsertAgentProjectScopeDto,
    requestId = '',
  ): Promise<AgentProjectScopeItemResponse> {
    const result = await this.repository.upsertOwnedAgentProjectScope({
      ownerUserId: actorId,
      agentId,
      projectId,
      scopedRole: dto.scopedRole,
      resolver: this.projectAccessResolver,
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
      case 'project_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND', {
          key: 'project:errors.notFound',
        });
      case 'project_forbidden':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'project:errors.forbidden',
        });
      case 'blocked_by_admin':
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'AGENT_BLOCKED_BY_PROJECT_ADMIN',
          { key: 'aiAgent:errors.blockedByProjectAdmin' },
        );
      case 'exceeds_owner_role':
        throw new ApiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'AGENT_SCOPE_EXCEEDS_OWNER_ROLE',
          { key: 'aiAgent:errors.scopeExceedsOwnerRole' },
        );
      case 'ok':
        this.logger.log(
          `ai_agents.scope_upserted actorId=${actorId} agentId=${agentId} projectId=${projectId} scopedRole=${dto.scopedRole} requestId=${requestId}`,
        );
        return result.item;
    }
  }

  async disableProjectScope(
    actorId: string,
    agentId: string,
    projectId: string,
    requestId = '',
  ): Promise<AgentProjectScopeItemResponse> {
    const result = await this.repository.disableOwnedAgentProjectScope({
      ownerUserId: actorId,
      agentId,
      projectId,
      resolver: this.projectAccessResolver,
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
      case 'project_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND', {
          key: 'project:errors.notFound',
        });
      case 'project_forbidden':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'project:errors.forbidden',
        });
      case 'ok':
        this.logger.log(
          `ai_agents.scope_disabled actorId=${actorId} agentId=${agentId} projectId=${projectId} requestId=${requestId}`,
        );
        return result.item;
    }
  }

  revokeScopesForOwner(
    manager: EntityManager,
    options: RevokeAgentScopesOptions,
  ): Promise<number> {
    return revokeAgentScopesForOwner(manager, options);
  }

  listForProject(
    ws: MemberWorkspace,
    project: AccessibleProject,
  ): Promise<ProjectAiAgentListResponse> {
    const includeOwnerEmail = ws.permissions.includes(
      'workspace.members.email.view',
    );
    return this.repository.listProjectAiAgents({
      workspaceId: ws.id,
      projectId: project.project.id,
      includeOwnerEmail,
      now: this.clock.now(),
    });
  }

  async setProjectBlock(
    ws: MemberWorkspace,
    project: AccessibleProject,
    actorId: string,
    agentId: string,
    blocked: boolean,
    requestId = '',
  ): Promise<ProjectAiAgentItemResponse> {
    const includeOwnerEmail = ws.permissions.includes(
      'workspace.members.email.view',
    );
    const result = await this.repository.setProjectAiAgentBlocked({
      workspaceId: ws.id,
      projectId: project.project.id,
      actorId,
      agentId,
      blocked,
      includeOwnerEmail,
      resolver: this.projectAccessResolver,
      now: this.clock.now(),
    });

    switch (result.kind) {
      case 'actor_inactive':
        throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
          key: 'errors:http.unauthenticated',
        });
      case 'project_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND', {
          key: 'project:errors.notFound',
        });
      case 'project_forbidden':
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'errors:forbidden',
        });
      case 'agent_not_found':
        throw new ApiException(HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND', {
          key: 'aiAgent:errors.notFound',
        });
      case 'ok':
        this.logger.log(
          `ai_agents.project_block_updated actorId=${actorId} projectId=${project.project.id} agentId=${agentId} blocked=${String(blocked)} requestId=${requestId}`,
        );
        return result.item;
    }
  }
}
