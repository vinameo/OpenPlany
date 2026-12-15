import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Clock, SystemClock } from '../auth/clock.js';
import { User } from '../auth/entities/user.entity.js';
import { RedisModule } from '../redis/redis.module.js';
import { PersonalAccessToken } from './entities/personalAccessToken.entity.js';
import { PatAuthService } from './patAuth.service.js';
import { PatRedisShieldService } from './patRedisShield.service.js';
import { PatAuthRepository } from './repositories/patAuth.repository.js';
import { TypeOrmPatAuthRepository } from './repositories/typeOrmPatAuth.repository.js';

@Module({
  imports: [RedisModule, TypeOrmModule.forFeature([PersonalAccessToken, User])],
  providers: [
    PatRedisShieldService,
    PatAuthService,
    { provide: Clock, useClass: SystemClock },
    { provide: PatAuthRepository, useClass: TypeOrmPatAuthRepository },
  ],
  exports: [PatRedisShieldService, PatAuthService, PatAuthRepository],
})
export class PatShieldModule {}
