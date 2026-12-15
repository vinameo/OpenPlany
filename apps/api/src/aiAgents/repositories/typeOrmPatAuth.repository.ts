import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, IsNull, MoreThan } from 'typeorm';
import { User } from '../../auth/entities/user.entity.js';
import { PersonalAccessToken } from '../entities/personalAccessToken.entity.js';
import type { CachedPatAuth } from '../patRedisShield.service.js';
import {
  PatAuthRepository,
  type PatHeartbeatRecord,
} from './patAuth.repository.js';

@Injectable()
export class TypeOrmPatAuthRepository extends PatAuthRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async findVerifiablePatByHash(
    tokenHash: string,
    now: Date,
  ): Promise<CachedPatAuth | null> {
    const manager = this.dataSource.manager;
    const pat = await manager.findOne(PersonalAccessToken, {
      where: {
        tokenHash,
        revokedAt: IsNull(),
        expiresAt: MoreThan(now),
      },
    });
    if (!pat) return null;

    const agent = await manager.findOne(User, {
      where: {
        id: pat.agentUserId,
        isBot: true,
        isActive: true,
        maskedAt: IsNull(),
      },
    });
    if (!agent) return null;

    const owner = await manager.findOne(User, {
      where: {
        id: pat.ownerUserId,
        isBot: false,
        isActive: true,
        maskedAt: IsNull(),
      },
    });
    if (!owner) return null;

    return {
      patId: pat.id,
      agentUserId: agent.id,
      agentHandle: agent.username,
      ownerUserId: owner.id,
      expiresAtMs: pat.expiresAt.getTime(),
    };
  }

  async recordHeartbeat(record: PatHeartbeatRecord): Promise<void> {
    const manager = this.dataSource.manager;
    await manager.update(
      PersonalAccessToken,
      { id: record.patId },
      {
        lastUsedAt: record.at,
        lastUsedIp: record.ip,
      },
    );
    await manager.update(
      User,
      { id: record.agentUserId },
      { lastActive: record.at },
    );
  }
}
