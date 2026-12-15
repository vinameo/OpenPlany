import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { User } from '../auth/entities/user.entity.js';
import { NoStoreMiddleware } from '../auth/noStore.middleware.js';
import { InMemorySlidingWindowLimiter } from '../common/slidingWindowLimiter.js';
import { ProjectAccessModule } from '../projects/access/projectAccess.module.js';
import { Project } from '../projects/entities/project.entity.js';
import { ProjectMember } from '../projects/entities/projectMember.entity.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { Workspace } from '../workspaces/entities/workspace.entity.js';
import { WorkspaceMember } from '../workspaces/entities/workspaceMember.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AiAgentsService } from './aiAgents.service.js';
import { AgentPatsService } from './agentPats.service.js';
import { AgentProjectScope } from './entities/agentProjectScope.entity.js';
import { PersonalAccessToken } from './entities/personalAccessToken.entity.js';
import { MyAiAgentsController } from './myAiAgents.controller.js';
import { MyAiAgentTokensController } from './myAiAgentTokens.controller.js';
import { MyAiAgentsWriteRateLimitGuard } from './myAiAgentsWriteRateLimitGuard.js';
import { passwordConfirmationProvider } from '../auth/passwordConfirmation.js';
import { PatIssueRateLimitGuard } from './patIssueRateLimitGuard.js';
import { PAT_ISSUE_REAUTH_CONFIRMATION_OPTIONS } from './patIssueConfirmation.js';
import { ProjectAiAgentsController } from './projectAiAgents.controller.js';
import { PatShieldModule } from './patShield.module.js';
import { AgentPatsRepository } from './repositories/agentPats.repository.js';
import { AiAgentsRepository } from './repositories/aiAgents.repository.js';
import { TypeOrmAgentPatsRepository } from './repositories/typeOrmAgentPats.repository.js';
import { TypeOrmAiAgentsRepository } from './repositories/typeOrmAiAgents.repository.js';
import {
  MY_AI_AGENTS_WRITE_LIMIT,
  MY_AI_AGENTS_WRITE_LIMITER,
  PAT_ISSUE_REAUTH_CONFIRMATION,
  PAT_ISSUE_WRITE_LIMIT,
  PAT_ISSUE_WRITE_LIMITER,
  PROJECT_AI_AGENT_WRITE_LIMIT_WINDOW,
  PROJECT_AI_AGENT_WRITE_LIMITER,
} from './tokens.js';

@Module({
  imports: [
    AuthModule,
    RolesModule,
    WorkspacesModule,
    ProjectsModule,
    ProjectAccessModule,
    PatShieldModule,
    TypeOrmModule.forFeature([
      User,
      AgentProjectScope,
      PersonalAccessToken,
      Project,
      ProjectMember,
      Workspace,
      WorkspaceMember,
    ]),
  ],
  controllers: [
    MyAiAgentsController,
    ProjectAiAgentsController,
    MyAiAgentTokensController,
  ],
  providers: [
    AiAgentsService,
    AgentPatsService,
    MyAiAgentsWriteRateLimitGuard,
    PatIssueRateLimitGuard,
    {
      provide: MY_AI_AGENTS_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter(MY_AI_AGENTS_WRITE_LIMIT),
    },
    {
      provide: PAT_ISSUE_WRITE_LIMITER,
      useFactory: () => new InMemorySlidingWindowLimiter(PAT_ISSUE_WRITE_LIMIT),
    },
    {
      provide: PROJECT_AI_AGENT_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter(PROJECT_AI_AGENT_WRITE_LIMIT_WINDOW),
    },
    passwordConfirmationProvider(
      PAT_ISSUE_REAUTH_CONFIRMATION,
      PAT_ISSUE_REAUTH_CONFIRMATION_OPTIONS,
    ),
    {
      provide: AiAgentsRepository,
      useClass: TypeOrmAiAgentsRepository,
    },
    {
      provide: AgentPatsRepository,
      useClass: TypeOrmAgentPatsRepository,
    },
  ],
  exports: [AiAgentsService, PROJECT_AI_AGENT_WRITE_LIMITER],
})
export class AiAgentsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(NoStoreMiddleware)
      .forRoutes(
        MyAiAgentsController,
        ProjectAiAgentsController,
        MyAiAgentTokensController,
      );
  }
}
