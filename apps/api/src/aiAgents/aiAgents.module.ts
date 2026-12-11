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
import { Workspace } from '../workspaces/entities/workspace.entity.js';
import { WorkspaceMember } from '../workspaces/entities/workspaceMember.entity.js';
import { AiAgentsService } from './aiAgents.service.js';
import { AgentProjectScope } from './entities/agentProjectScope.entity.js';
import { MyAiAgentsController } from './myAiAgents.controller.js';
import { MyAiAgentsWriteRateLimitGuard } from './myAiAgentsWriteRateLimitGuard.js';
import { AiAgentsRepository } from './repositories/aiAgents.repository.js';
import { TypeOrmAiAgentsRepository } from './repositories/typeOrmAiAgents.repository.js';
import {
  MY_AI_AGENTS_WRITE_LIMIT,
  MY_AI_AGENTS_WRITE_LIMITER,
} from './tokens.js';

@Module({
  imports: [
    AuthModule,
    ProjectAccessModule,
    TypeOrmModule.forFeature([
      User,
      AgentProjectScope,
      Project,
      Workspace,
      WorkspaceMember,
    ]),
  ],
  controllers: [MyAiAgentsController],
  providers: [
    AiAgentsService,
    MyAiAgentsWriteRateLimitGuard,
    {
      provide: MY_AI_AGENTS_WRITE_LIMITER,
      useFactory: () =>
        new InMemorySlidingWindowLimiter(MY_AI_AGENTS_WRITE_LIMIT),
    },
    {
      provide: AiAgentsRepository,
      useClass: TypeOrmAiAgentsRepository,
    },
  ],
  exports: [AiAgentsService],
})
export class AiAgentsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(NoStoreMiddleware).forRoutes(MyAiAgentsController);
  }
}
