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
import { AgentProjectScope } from './entities/agentProjectScope.entity.js';
import { MyAiAgentsController } from './myAiAgents.controller.js';
import { MyAiAgentsWriteRateLimitGuard } from './myAiAgentsWriteRateLimitGuard.js';
import { ProjectAiAgentsController } from './projectAiAgents.controller.js';
import { AiAgentsRepository } from './repositories/aiAgents.repository.js';
import { TypeOrmAiAgentsRepository } from './repositories/typeOrmAiAgents.repository.js';
import {
  MY_AI_AGENTS_WRITE_LIMIT,
  MY_AI_AGENTS_WRITE_LIMITER,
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
    TypeOrmModule.forFeature([
      User,
      AgentProjectScope,
      Project,
      ProjectMember,
      Workspace,
      WorkspaceMember,
    ]),
  ],
  controllers: [MyAiAgentsController, ProjectAiAgentsController],
  providers: [
    AiAgentsService,
    MyAiAgentsWriteRateLimitGuard,
    {
      provide: MY_AI_AGENTS_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter(MY_AI_AGENTS_WRITE_LIMIT),
    },
    {
      provide: PROJECT_AI_AGENT_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter(PROJECT_AI_AGENT_WRITE_LIMIT_WINDOW),
    },
    {
      provide: AiAgentsRepository,
      useClass: TypeOrmAiAgentsRepository,
    },
  ],
  exports: [AiAgentsService, PROJECT_AI_AGENT_WRITE_LIMITER],
})
export class AiAgentsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(NoStoreMiddleware)
      .forRoutes(MyAiAgentsController, ProjectAiAgentsController);
  }
}
