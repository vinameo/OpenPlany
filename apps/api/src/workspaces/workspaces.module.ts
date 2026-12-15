import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { NoStoreMiddleware } from '../auth/noStore.middleware.js';
import { InMemorySlidingWindowLimiter } from '../common/slidingWindowLimiter.js';
import { User } from '../auth/entities/user.entity.js';
import { Workspace } from './entities/workspace.entity.js';
import { WorkspaceMember } from './entities/workspaceMember.entity.js';
import { WorkspaceMemberRoleHistory } from './entities/workspaceMemberRoleHistory.entity.js';
import { RolePermission } from '../roles/entities/rolePermission.entity.js';
import { LoggingWorkspaceEvents } from './events/loggingWorkspaceEvents.js';
import { WorkspaceEvents } from './events/workspaceEvents.js';
import { TypeOrmWorkspacesRepository } from './repositories/typeOrmWorkspaces.repository.js';
import { WorkspacesRepository } from './repositories/workspaces.repository.js';
import {
  MEMBER_CANDIDATE_ALERT_LIMITER,
  MEMBER_CANDIDATE_LIMITER,
  ROLE_CHANGE_PREVIEW_ALERT_LIMITER,
  ROLE_CHANGE_PREVIEW_LIMITER,
  ROLE_FORBIDDEN_ALERT_LIMITER,
  SLUG_CHECK_LIMITER,
  WORKSPACE_WRITE_LIMITER,
} from './tokens.js';
import { WorkspaceMemberGuard } from './workspaceMemberGuard.js';
import { WorkspacePermissionGuard } from './workspacePermissionGuard.js';
import { WorkspaceWriteRateLimitGuard } from './workspaceWriteRateLimitGuard.js';
import { MemberCandidateRateLimitGuard } from './members/memberCandidateRateLimitGuard.js';
import { RoleChangePreviewRateLimitGuard } from './members/roleChangePreviewRateLimitGuard.js';
import { WorkspacesController } from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';
import { WorkspaceMembersController } from './members/workspaceMembers.controller.js';
import { WorkspaceMembersService } from './members/workspaceMembers.service.js';
import { WorkspaceMembersRepository } from './members/workspaceMembers.repository.js';
import { TypeOrmWorkspaceMembersRepository } from './members/typeOrmWorkspaceMembers.repository.js';

import { ProjectAccessModule } from '../projects/access/projectAccess.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { PatShieldModule } from '../aiAgents/patShield.module.js';
import { Project } from '../projects/entities/project.entity.js';
import { ProjectMember } from '../projects/entities/projectMember.entity.js';
import { ProjectMemberRoleHistory } from '../projects/entities/projectMemberRoleHistory.entity.js';
import { AgentProjectScope } from '../aiAgents/entities/agentProjectScope.entity.js';

@Module({
  imports: [
    AuthModule,
    RolesModule,
    ProjectAccessModule,
    PatShieldModule,
    TypeOrmModule.forFeature([
      User,
      Workspace,
      WorkspaceMember,
      WorkspaceMemberRoleHistory,
      RolePermission,
      Project,
      ProjectMember,
      ProjectMemberRoleHistory,
      AgentProjectScope,
    ]),
  ],
  controllers: [WorkspacesController, WorkspaceMembersController],
  providers: [
    WorkspacesService,
    WorkspaceMembersService,
    WorkspaceMemberGuard,
    WorkspacePermissionGuard,
    WorkspaceWriteRateLimitGuard,
    MemberCandidateRateLimitGuard,
    RoleChangePreviewRateLimitGuard,
    {
      provide: WorkspacesRepository,
      useClass: TypeOrmWorkspacesRepository,
    },
    {
      provide: WorkspaceMembersRepository,
      useClass: TypeOrmWorkspaceMembersRepository,
    },
    {
      provide: WorkspaceEvents,
      useClass: LoggingWorkspaceEvents,
    },
    {
      provide: SLUG_CHECK_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 60, windowMs: 60_000 }),
    },
    {
      provide: WORKSPACE_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 30, windowMs: 600_000 }),
    },
    {
      provide: MEMBER_CANDIDATE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 60, windowMs: 60_000 }),
    },
    {
      provide: MEMBER_CANDIDATE_ALERT_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 1, windowMs: 600_000 }),
    },
    {
      provide: ROLE_CHANGE_PREVIEW_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 60, windowMs: 60_000 }),
    },
    {
      provide: ROLE_CHANGE_PREVIEW_ALERT_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 1, windowMs: 60_000 }),
    },
    {
      provide: ROLE_FORBIDDEN_ALERT_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 1, windowMs: 600_000 }),
    },
  ],
  exports: [
    WorkspacesService,
    WorkspacesRepository,
    WorkspaceMembersService,
    WorkspaceMembersRepository,
    WorkspaceMemberGuard,
    WorkspacePermissionGuard,
    WorkspaceWriteRateLimitGuard,
    WORKSPACE_WRITE_LIMITER,
    MEMBER_CANDIDATE_LIMITER,
    MEMBER_CANDIDATE_ALERT_LIMITER,
    MemberCandidateRateLimitGuard,
  ],
})
export class WorkspacesModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(NoStoreMiddleware)
      .forRoutes(WorkspacesController, WorkspaceMembersController);
  }
}
