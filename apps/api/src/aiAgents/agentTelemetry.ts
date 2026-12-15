import { Logger } from '@nestjs/common';
import {
  type EntityManager,
  In,
  IsNull,
  MoreThan,
  type FindOptionsWhere,
} from 'typeorm';
import type { AgentActivityTelemetry, PatLoopAlert } from '@repo/contracts';
import { redisErrorCode } from '../redis/redis.module.js';
import { PersonalAccessToken } from './entities/personalAccessToken.entity.js';
import { PatRedisShieldService } from './patRedisShield.service.js';

const logger = new Logger('AgentTelemetry');

export interface TelemetryAgentRow {
  id: string;
  lastActive: Date | null;
}

function compareTimestamps(a: string | null, b: string): boolean {
  if (a === null) return true;
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  return Number.isFinite(bMs) && (!Number.isFinite(aMs) || bMs > aMs);
}

/**
 * Builds `lastSeenAt` and `loopAlert` for a bounded list of AI agents:
 * `lastSeenAt` merges the persisted `users.last_active` with the live Redis
 * `pat:seen:<patId>` timestamps, and `loopAlert` surfaces the newest active
 * `pat:last_trip:<patId>` record. Redis failures degrade to the DB values and
 * `loopAlert: null` without failing the list request.
 */
export async function loadAgentTelemetry(params: {
  manager: EntityManager;
  patShield: PatRedisShieldService;
  agents: readonly TelemetryAgentRow[];
  now: Date;
}): Promise<Map<string, AgentActivityTelemetry>> {
  const result = new Map<string, AgentActivityTelemetry>();
  for (const agent of params.agents) {
    result.set(agent.id, {
      lastSeenAt:
        agent.lastActive !== null ? agent.lastActive.toISOString() : null,
      loopAlert: null,
    });
  }
  if (params.agents.length === 0) return result;

  const where: FindOptionsWhere<PersonalAccessToken> = {
    agentUserId: In(params.agents.map((agent) => agent.id)),
    revokedAt: IsNull(),
    expiresAt: MoreThan(params.now),
  };
  const pats = await params.manager.find(PersonalAccessToken, {
    where,
    select: { id: true, agentUserId: true },
  });
  if (pats.length === 0) return result;

  const patIds = pats.map((pat) => pat.id);
  let seen: Map<string, string>;
  let alerts: Map<string, PatLoopAlert>;
  try {
    [seen, alerts] = await Promise.all([
      params.patShield.getSeenTimestamps(patIds),
      params.patShield.getLoopAlerts(patIds),
    ]);
  } catch (error) {
    logger.warn(
      `agent_telemetry.redis_fallback agents=${params.agents.length} code=${redisErrorCode(error)}`,
    );
    return result;
  }

  for (const pat of pats) {
    const entry = result.get(pat.agentUserId);
    if (!entry) continue;
    const seenAt = seen.get(pat.id);
    if (seenAt !== undefined && compareTimestamps(entry.lastSeenAt, seenAt)) {
      entry.lastSeenAt = seenAt;
    }
    const alert = alerts.get(pat.id);
    if (
      alert !== undefined &&
      (entry.loopAlert === null ||
        compareTimestamps(entry.loopAlert.trippedAt, alert.trippedAt))
    ) {
      entry.loopAlert = alert;
    }
  }
  return result;
}
