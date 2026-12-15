import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { User } from '../auth/entities/user.entity.js';
import { NoStoreMiddleware } from '../auth/noStore.middleware.js';
import { passwordConfirmationProvider } from '../auth/passwordConfirmation.js';
import { InMemorySlidingWindowLimiter } from '../common/slidingWindowLimiter.js';
import { ADMIN_REAUTH_CONFIRMATION_OPTIONS } from './adminReauthentication.js';
import { UserEventsModule } from '../users/events/userEvents.module.js';
import { AdminUsersController } from './adminUsers.controller.js';
import { AdminUsersService } from './adminUsers.service.js';
import { InstanceAdminGuard } from './instanceAdminGuard.js';
import {
  AdminUsersRepository,
  TypeOrmAdminUsersRepository,
} from './repositories/adminUsersRepository.js';
import { AdminRolesController } from './roles/adminRoles.controller.js';
import { AdminRolesService } from './roles/adminRoles.service.js';
import { RolePermissionsRepository } from './roles/repositories/rolePermissionsRepository.js';
import { TypeOrmRolePermissionsRepository } from './roles/repositories/typeOrmRolePermissions.repository.js';
import { RolePermissionsWriteRateLimitGuard } from './roles/rolePermissionsWriteRateLimitGuard.js';
import { ROLE_PERMISSIONS_WRITE_LIMITER } from './roles/tokens.js';
import {
  ADMIN_REAUTH_CONFIRMATION,
  ADMIN_USERS_READ_LIMITER,
  ADMIN_USERS_WRITE_LIMITER,
  USER_CREATE_LIMITER,
} from './tokens.js';
import {
  AdminUsersReadRateLimitGuard,
  AdminUsersWriteRateLimitGuard,
} from './adminUsersRateLimitGuards.js';
import { Permission } from '../roles/entities/permission.entity.js';
import { Role } from '../roles/entities/role.entity.js';
import { RolePermission } from '../roles/entities/rolePermission.entity.js';
import { RolePermissionHistory } from '../roles/entities/rolePermissionHistory.entity.js';
import { UserCreateRateLimitGuard } from './userCreateRateLimitGuard.js';
import { RolesModule } from '../roles/roles.module.js';
import { PatShieldModule } from '../aiAgents/patShield.module.js';
import { AgentProjectScope } from '../aiAgents/entities/agentProjectScope.entity.js';
import { PersonalAccessToken } from '../aiAgents/entities/personalAccessToken.entity.js';
import { Project } from '../projects/entities/project.entity.js';
import { Workspace } from '../workspaces/entities/workspace.entity.js';
import { AdminAiAgentsController } from './aiAgents/adminAiAgents.controller.js';
import { AdminAiAgentsService } from './aiAgents/adminAiAgents.service.js';
import { AdminAiAgentsRepository } from './aiAgents/repositories/adminAiAgents.repository.js';
import { TypeOrmAdminAiAgentsRepository } from './aiAgents/repositories/typeOrmAdminAiAgents.repository.js';
import { AdminAiAgentTokensController } from './aiAgents/adminAiAgentTokens.controller.js';
import { AdminAiAgentPatsService } from './aiAgents/adminAiAgentPats.service.js';
import { AdminAiAgentPatsRepository } from './aiAgents/repositories/adminAiAgentPats.repository.js';
import { TypeOrmAdminAiAgentPatsRepository } from './aiAgents/repositories/typeOrmAdminAiAgentPats.repository.js';

@Module({
  imports: [
    AuthModule,
    RolesModule,
    UserEventsModule,
    PatShieldModule,
    TypeOrmModule.forFeature([
      User,
      Role,
      Permission,
      RolePermission,
      RolePermissionHistory,
      AgentProjectScope,
      PersonalAccessToken,
      Project,
      Workspace,
    ]),
  ],
  controllers: [
    AdminUsersController,
    AdminRolesController,
    AdminAiAgentsController,
    AdminAiAgentTokensController,
  ],
  providers: [
    AdminUsersService,
    AdminAiAgentsService,
    AdminAiAgentPatsService,
    passwordConfirmationProvider(
      ADMIN_REAUTH_CONFIRMATION,
      ADMIN_REAUTH_CONFIRMATION_OPTIONS,
    ),
    AdminRolesService,
    InstanceAdminGuard,
    UserCreateRateLimitGuard,
    RolePermissionsWriteRateLimitGuard,
    AdminUsersReadRateLimitGuard,
    AdminUsersWriteRateLimitGuard,
    {
      provide: USER_CREATE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 20, windowMs: 600_000 }),
    },
    {
      provide: ADMIN_USERS_READ_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 120, windowMs: 60_000 }),
    },
    {
      provide: ADMIN_USERS_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 60, windowMs: 600_000 }),
    },
    {
      provide: ROLE_PERMISSIONS_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter({ limit: 30, windowMs: 600_000 }),
    },
    { provide: AdminUsersRepository, useClass: TypeOrmAdminUsersRepository },
    {
      provide: AdminAiAgentsRepository,
      useClass: TypeOrmAdminAiAgentsRepository,
    },
    {
      provide: AdminAiAgentPatsRepository,
      useClass: TypeOrmAdminAiAgentPatsRepository,
    },
    {
      provide: RolePermissionsRepository,
      useClass: TypeOrmRolePermissionsRepository,
    },
  ],
})
export class AdminModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Responses carry administrative or role permission settings that must not be cached
    consumer
      .apply(NoStoreMiddleware)
      .forRoutes(
        AdminUsersController,
        AdminRolesController,
        AdminAiAgentsController,
        AdminAiAgentTokensController,
      );
  }
}
