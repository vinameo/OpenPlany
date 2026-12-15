import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import { validateEnv } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { UsersModule } from './users/users.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';
import { WorkItemsModule } from './workItems/workItems.module.js';
import { StatesModule } from './states/states.module.js';
import { PrioritiesModule } from './priorities/priorities.module.js';
import { AiAgentsModule } from './aiAgents/aiAgents.module.js';
import { PatShieldModule } from './aiAgents/patShield.module.js';
import { ApiExceptionFilter } from './common/apiExceptionFilter.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Real env vars (e.g. from docker compose) take precedence over .env files.
      envFilePath: ['.env.local', '.env'],
      validate: validateEnv,
    }),
    DatabaseModule,
    AuthModule,
    AdminModule,
    UsersModule,
    WorkspacesModule,
    ProjectsModule,
    WorkItemsModule,
    StatesModule,
    PrioritiesModule,
    AiAgentsModule,
    PatShieldModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
