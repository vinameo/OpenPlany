import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import {
  PAT_AUTH_CACHE_TTL_SECONDS,
  PAT_HEARTBEAT_FLUSH_SECONDS,
  PAT_LOOP_COOLDOWN_SECONDS,
  PAT_LOOP_ERROR_THRESHOLD,
  PAT_LOOP_WINDOW_SECONDS,
  PAT_RATE_LIMIT_PER_MINUTE,
  type PatLoopAlert,
} from '@repo/contracts';
import { REDIS_CLIENT, redisErrorCode } from '../redis/redis.module.js';

/** Redis TTL of the reverse-index sets (longer than the auth cache TTL). */
export const PAT_INDEX_TTL_SECONDS = 600;
/** Live `pat:seen:<patId>` heartbeat key TTL in seconds. */
export const PAT_SEEN_TTL_SECONDS = 86_400;
/** Rate-limit sliding window in milliseconds. */
export const PAT_RATE_LIMIT_WINDOW_MS = 60_000;
/** Lifetime of the `pat:last_trip:<patId>` UI alert record in seconds. */
export const PAT_LAST_TRIP_TTL_SECONDS = 86_400;
/** Initial backoff before retrying a failed Redis eviction. */
const EVICTION_RETRY_INITIAL_MS = 250;
/** Maximum backoff between two retries of a failed Redis eviction. */
const EVICTION_RETRY_MAX_MS = 5_000;

interface PendingEviction {
  key: string;
  label: string;
  run: () => Promise<void>;
  deadlineMs: number;
  nextDelayMs: number;
  timer: NodeJS.Timeout | null;
}

/** Environment-namespaced root of every PAT shield key. */
export function patRedisKeyPrefix(nodeEnv: string | undefined): string {
  const namespace = nodeEnv === 'test' ? 'e2e' : 'op';
  return `${namespace}:pat:`;
}

/** Cached PAT metadata stored in `<ns>:pat:auth:<tokenHash>`. */
export interface CachedPatAuth {
  patId: string;
  agentUserId: string;
  agentHandle: string;
  ownerUserId: string;
  expiresAtMs: number;
}

export interface PatRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface PatEvictionTarget {
  patId: string;
  tokenHash: string;
  agentUserId?: string;
  ownerUserId?: string;
}

const CACHE_PAT_LUA = `
local currentEpoch = redis.call('GET', KEYS[4]) or '0'
if currentEpoch ~= ARGV[6] then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2]))
redis.call('SADD', KEYS[2], ARGV[4], ARGV[5])
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3]))
redis.call('SADD', KEYS[3], ARGV[4], ARGV[5])
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[3]))
return 1
`;

const RATE_LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local oldest = now - window
redis.call('ZREMRANGEBYSCORE', key, '-inf', oldest)
local count = redis.call('ZCARD', key)
if count >= limit then
  local first = redis.call('ZRANGEBYSCORE', key, '-inf', '+inf', 'LIMIT', 0, 1, 'WITHSCORES')
  local retryMs = window
  if first and #first >= 2 then
    retryMs = tonumber(first[2]) + window - now
  end
  local retrySec = math.ceil(retryMs / 1000)
  if retrySec < 1 then retrySec = 1 end
  if retrySec > 60 then retrySec = 60 end
  return {0, retrySec}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return {1, 0}
`;

const EVICT_PAT_LUA = `
redis.call('DEL', KEYS[1], KEYS[2], KEYS[3])
redis.call('ZREM', KEYS[5], ARGV[2])
redis.call('INCR', KEYS[4])
for i = 6, #KEYS do
  redis.call('SREM', KEYS[i], ARGV[1], ARGV[2])
end
return 1
`;

const LOOP_ERROR_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
if count > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'EX', tonumber(ARGV[3]))
  redis.call('SET', KEYS[3], ARGV[4], 'EX', tonumber(ARGV[5]))
  redis.call('ZADD', KEYS[4], tonumber(ARGV[7]), ARGV[6])
  redis.call('EXPIRE', KEYS[4], tonumber(ARGV[5]))
end
return count
`;

const EVICT_INDEX_LUA = `
local idxKey = KEYS[1]
local prefix = ARGV[1]
redis.call('INCR', KEYS[2])
local members = redis.call('SMEMBERS', idxKey)
local evicted = 0
for _, member in ipairs(members) do
  if string.find(member, '-', 1, true) then
    redis.call('DEL', prefix .. 'tripped:' .. member, prefix .. 'last_trip:' .. member)
    redis.call('ZREM', KEYS[3], member)
    evicted = evicted + 1
  else
    local authKey = prefix .. 'auth:' .. member
    local raw = redis.call('GET', authKey)
    if raw then
      local ok, decoded = pcall(cjson.decode, raw)
      if ok and type(decoded) == 'table' and decoded.patId then
        redis.call('DEL', prefix .. 'tripped:' .. decoded.patId, prefix .. 'last_trip:' .. decoded.patId)
        redis.call('ZREM', KEYS[3], decoded.patId)
      end
    end
    redis.call('DEL', authKey)
    evicted = evicted + 1
  end
end
redis.call('DEL', idxKey)
return evicted
`;

/**
 * Redis 8 PAT shield: environment-namespaced auth cache with reverse index
 * sets, atomic Lua `0ms` eviction, atomic sliding-window rate limiting and
 * the `60s` heartbeat throttle (`design.md` §1).
 */
@Injectable()
export class PatRedisShieldService implements OnModuleDestroy {
  private readonly logger = new Logger(PatRedisShieldService.name);
  private readonly namespace: string;
  private readonly keyPrefix: string;
  private readonly pendingEvictions = new Map<string, PendingEviction>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    config: ConfigService,
  ) {
    this.namespace = config.get<string>('NODE_ENV') === 'test' ? 'e2e' : 'op';
    this.keyPrefix = patRedisKeyPrefix(config.get<string>('NODE_ENV'));
  }

  /** `<ns>:pat:auth:<tokenHash>` */
  authKey(tokenHash: string): string {
    return `${this.namespace}:pat:auth:${tokenHash}`;
  }

  /** `<ns>:pat:idx:agent:<agentUserId>` */
  agentIndexKey(agentUserId: string): string {
    return `${this.namespace}:pat:idx:agent:${agentUserId}`;
  }

  /** `<ns>:pat:idx:owner:<ownerUserId>` */
  ownerIndexKey(ownerUserId: string): string {
    return `${this.namespace}:pat:idx:owner:${ownerUserId}`;
  }

  /** `<ns>:pat:idx:tripped` — atomic ZSET of currently tripped PAT ids. */
  trippedIndexKey(): string {
    return `${this.namespace}:pat:idx:tripped`;
  }

  /** `<ns>:pat:tripped:<patId>` */
  trippedKey(patId: string): string {
    return `${this.namespace}:pat:tripped:${patId}`;
  }

  /** `<ns>:pat:last_trip:<patId>` */
  lastTripKey(patId: string): string {
    return `${this.namespace}:pat:last_trip:${patId}`;
  }

  /** `<ns>:pat:rl:<patId>` */
  rateLimitKey(patId: string): string {
    return `${this.namespace}:pat:rl:${patId}`;
  }

  /** `<ns>:pat:seen:<patId>` */
  seenKey(patId: string): string {
    return `${this.namespace}:pat:seen:${patId}`;
  }

  /** `<ns>:pat:db_flush:<patId>` */
  dbFlushKey(patId: string): string {
    return `${this.namespace}:pat:db_flush:${patId}`;
  }

  /** `<ns>:pat:epoch` — bumped atomically by every eviction. */
  epochKey(): string {
    return `${this.namespace}:pat:epoch`;
  }

  /** `<ns>:pat:err:<patId>:<method>:<routeTemplate>:<errorCode>` */
  loopErrorKey(
    patId: string,
    method: string,
    routeTemplate: string,
    errorCode: string,
  ): string {
    return `${this.namespace}:pat:err:${patId}:${method}:${routeTemplate}:${errorCode}`;
  }

  async getCachedAuth(tokenHash: string): Promise<CachedPatAuth | null> {
    const raw = await this.redis.get(this.authKey(tokenHash));
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isCachedPatAuth(parsed)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Reads the namespace eviction epoch. `PatAuthService` captures it before
   * the PostgreSQL verification so a stale verification cannot repopulate
   * the cache after an eviction bumped the epoch.
   */
  async getEvictionEpoch(): Promise<string> {
    const raw = await this.redis.get(this.epochKey());
    return raw ?? '0';
  }

  async cachePatAuth(params: {
    tokenHash: string;
    auth: CachedPatAuth;
    expectedEpoch: string;
  }): Promise<boolean> {
    const result = await this.redis.eval(
      CACHE_PAT_LUA,
      4,
      this.authKey(params.tokenHash),
      this.agentIndexKey(params.auth.agentUserId),
      this.ownerIndexKey(params.auth.ownerUserId),
      this.epochKey(),
      JSON.stringify(params.auth),
      PAT_AUTH_CACHE_TTL_SECONDS,
      PAT_INDEX_TTL_SECONDS,
      params.tokenHash,
      params.auth.patId,
      params.expectedEpoch,
    );
    return Number(result) === 1;
  }

  async consumeRateLimit(
    patId: string,
    now: Date,
  ): Promise<PatRateLimitResult> {
    const nowMs = now.getTime();
    const result = await this.redis.eval(
      RATE_LIMIT_LUA,
      1,
      this.rateLimitKey(patId),
      nowMs,
      PAT_RATE_LIMIT_WINDOW_MS,
      PAT_RATE_LIMIT_PER_MINUTE,
      `${nowMs}:${randomUUID()}`,
    );
    if (!Array.isArray(result) || result.length < 2) {
      throw new Error('Unexpected PAT rate-limit Redis reply');
    }
    const allowed = Number(result[0]) === 1;
    const retryAfterSeconds = Number(result[1]);
    return {
      allowed,
      retryAfterSeconds:
        Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? Math.ceil(retryAfterSeconds)
          : 1,
    };
  }

  /**
   * Counts one `400`/`409`/`422` failure for `(patId, method, routeTemplate,
   * errorCode)` over the `15s` window. Once the count exceeds the threshold
   * (`> 5`), trips `pat:tripped:<patId>` for `60s` and records
   * `pat:last_trip:<patId>` for `24h` in the same atomic Lua call.
   */
  async recordBusinessError(params: {
    patId: string;
    method: string;
    routeTemplate: string;
    tokenPrefix: string;
    errorCode: string;
    now: Date;
  }): Promise<boolean> {
    const lastTrip: PatLoopAlert = {
      patId: params.patId,
      tokenPrefix: params.tokenPrefix,
      errorCode: params.errorCode,
      route: params.routeTemplate,
      trippedAt: params.now.toISOString(),
    };
    const expiresAtMs = params.now.getTime() + PAT_LAST_TRIP_TTL_SECONDS * 1000;
    const count = await this.redis.eval(
      LOOP_ERROR_LUA,
      4,
      this.loopErrorKey(
        params.patId,
        params.method,
        params.routeTemplate,
        params.errorCode,
      ),
      this.trippedKey(params.patId),
      this.lastTripKey(params.patId),
      this.trippedIndexKey(),
      PAT_LOOP_WINDOW_SECONDS,
      PAT_LOOP_ERROR_THRESHOLD,
      PAT_LOOP_COOLDOWN_SECONDS,
      JSON.stringify(lastTrip),
      PAT_LAST_TRIP_TTL_SECONDS,
      params.patId,
      expiresAtMs,
    );
    return Number(count) > PAT_LOOP_ERROR_THRESHOLD;
  }

  /** Remaining `pat:tripped:<patId>` cooldown seconds, or null when not tripped. */
  async getLoopCooldownSeconds(patId: string): Promise<number | null> {
    const ttl = await this.redis.ttl(this.trippedKey(patId));
    if (ttl === -2) return null;
    if (ttl === -1) return PAT_LOOP_COOLDOWN_SECONDS;
    return Math.min(PAT_LOOP_COOLDOWN_SECONDS, Math.max(1, ttl));
  }

  /** Reads live `pat:seen:<patId>` timestamps for telemetry enrichment. */
  async getSeenTimestamps(
    patIds: readonly string[],
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (patIds.length === 0) return result;
    const values = await this.redis.mget(
      ...patIds.map((patId) => this.seenKey(patId)),
    );
    patIds.forEach((patId, index) => {
      const value = values[index];
      if (typeof value !== 'string') return;
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) {
        result.set(patId, new Date(parsed).toISOString());
      }
    });
    return result;
  }

  /**
   * Resolves active tripped PAT ids from the atomic `<ns>:pat:idx:tripped`
   * ZSET without keyspace scans: expired scores are pruned with
   * `ZREMRANGEBYSCORE`, live `pat:last_trip:<patId>` payloads are verified via
   * a single `MGET`, and stale ids whose alert key vanished are removed.
   * Redis failures degrade to an empty list.
   */
  async getActiveTrippedPatIds(now: Date): Promise<string[]> {
    try {
      const indexKey = this.trippedIndexKey();
      await this.redis.zremrangebyscore(indexKey, '-inf', now.getTime());
      const patIds = await this.redis.zrange(indexKey, 0, -1);
      if (patIds.length === 0) return [];
      const alerts = await this.getLoopAlerts(patIds);
      const stale = patIds.filter((patId) => !alerts.has(patId));
      if (stale.length > 0) {
        await this.redis.zrem(indexKey, ...stale);
      }
      return patIds.filter((patId) => alerts.has(patId));
    } catch (error) {
      this.logger.warn(
        `pat_shield.tripped_index_fallback code=${redisErrorCode(error)}`,
      );
      return [];
    }
  }

  /** Reads `pat:last_trip:<patId>` alerts for telemetry enrichment. */
  async getLoopAlerts(
    patIds: readonly string[],
  ): Promise<Map<string, PatLoopAlert>> {
    const result = new Map<string, PatLoopAlert>();
    if (patIds.length === 0) return result;
    const values = await this.redis.mget(
      ...patIds.map((patId) => this.lastTripKey(patId)),
    );
    patIds.forEach((patId, index) => {
      const raw = values[index];
      if (typeof raw !== 'string') return;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (isPatLoopAlert(parsed)) result.set(patId, parsed);
      } catch {
        // Malformed alert payloads are ignored; telemetry degrades to null.
      }
    });
    return result;
  }

  /**
   * Updates the live `pat:seen:<patId>` timestamp on every call; returns
   * true only for the single request that wins the `60s` `SET NX` flush gate.
   */
  async recordHeartbeat(patId: string, at: Date): Promise<boolean> {
    await this.redis.set(
      this.seenKey(patId),
      at.toISOString(),
      'EX',
      PAT_SEEN_TTL_SECONDS,
    );
    const claimed = await this.redis.set(
      this.dbFlushKey(patId),
      '1',
      'EX',
      PAT_HEARTBEAT_FLUSH_SECONDS,
      'NX',
    );
    return claimed === 'OK';
  }

  /** True while a failed Redis eviction is waiting for its retry. */
  hasPendingEvictions(): boolean {
    return this.pendingEvictions.size > 0;
  }

  onModuleDestroy(): void {
    for (const entry of this.pendingEvictions.values()) {
      if (entry.timer !== null) clearTimeout(entry.timer);
    }
    this.pendingEvictions.clear();
  }

  /** Deletes one PAT's auth cache plus loop-trip keys synchronously. */
  async evictPat(target: PatEvictionTarget): Promise<void> {
    const key = `pat:${target.patId}:${target.tokenHash}`;
    try {
      await this.runEvictPat(target);
      this.clearPendingEviction(key);
    } catch (error) {
      this.logger.error(
        `pat_shield.evict_failed kind=pat patId=${target.patId} code=${redisErrorCode(error)}`,
      );
      this.scheduleEvictionRetry(key, `pat patId=${target.patId}`, () =>
        this.runEvictPat(target),
      );
    }
  }

  /** Atomically evicts every cached PAT of one AI agent (`0ms`). */
  async evictAgentCache(agentUserId: string): Promise<void> {
    await this.evictIndex(
      'agent',
      agentUserId,
      this.agentIndexKey(agentUserId),
    );
  }

  /** Atomically evicts every cached PAT sponsored by one owner (`0ms`). */
  async evictOwnerCache(ownerUserId: string): Promise<void> {
    await this.evictIndex(
      'owner',
      ownerUserId,
      this.ownerIndexKey(ownerUserId),
    );
  }

  /**
   * Clears every `e2e:pat:*` key (e2e isolation). Refuses to touch the
   * production `op:pat:*` namespace.
   */
  async clearTestNamespace(): Promise<void> {
    if (this.namespace !== 'e2e') {
      throw new Error('Refusing to clear a non-test PAT Redis namespace');
    }
    const pattern = `${this.keyPrefix}*`;
    let cursor = '0';
    do {
      const [nextCursor, keys] = await this.redis.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        500,
      );
      cursor = nextCursor;
      if (keys.length > 0) {
        await this.redis.del(...keys);
      }
    } while (cursor !== '0');
  }

  private async runEvictPat(target: PatEvictionTarget): Promise<void> {
    const keys = [
      this.authKey(target.tokenHash),
      this.trippedKey(target.patId),
      this.lastTripKey(target.patId),
      this.epochKey(),
      this.trippedIndexKey(),
    ];
    if (target.agentUserId !== undefined) {
      keys.push(this.agentIndexKey(target.agentUserId));
    }
    if (target.ownerUserId !== undefined) {
      keys.push(this.ownerIndexKey(target.ownerUserId));
    }
    await this.redis.eval(
      EVICT_PAT_LUA,
      keys.length,
      ...keys,
      target.tokenHash,
      target.patId,
    );
  }

  private async evictIndex(
    kind: 'agent' | 'owner',
    id: string,
    idxKey: string,
  ): Promise<void> {
    const key = `idx:${kind}:${id}`;
    try {
      await this.runEvictIndex(idxKey);
      this.clearPendingEviction(key);
    } catch (error) {
      this.logger.error(
        `pat_shield.evict_failed kind=${kind} id=${id} code=${redisErrorCode(error)}`,
      );
      this.scheduleEvictionRetry(key, `${kind} id=${id}`, () =>
        this.runEvictIndex(idxKey),
      );
    }
  }

  private async runEvictIndex(idxKey: string): Promise<void> {
    await this.redis.eval(
      EVICT_INDEX_LUA,
      3,
      idxKey,
      this.epochKey(),
      this.trippedIndexKey(),
      this.keyPrefix,
    );
  }

  private scheduleEvictionRetry(
    key: string,
    label: string,
    run: () => Promise<void>,
  ): void {
    if (this.pendingEvictions.has(key)) return;
    const entry: PendingEviction = {
      key,
      label,
      run,
      deadlineMs: Date.now() + PAT_AUTH_CACHE_TTL_SECONDS * 1000,
      nextDelayMs: EVICTION_RETRY_INITIAL_MS,
      timer: null,
    };
    this.pendingEvictions.set(key, entry);
    this.armEvictionRetry(entry);
  }

  private armEvictionRetry(entry: PendingEviction): void {
    const remainingMs = Math.max(0, entry.deadlineMs - Date.now());
    const delayMs = Math.min(entry.nextDelayMs, remainingMs);
    const timer = setTimeout(() => {
      void this.retryEviction(entry);
    }, delayMs);
    timer.unref?.();
    entry.timer = timer;
  }

  private async retryEviction(entry: PendingEviction): Promise<void> {
    if (this.pendingEvictions.get(entry.key) !== entry) return;
    entry.timer = null;
    if (Date.now() >= entry.deadlineMs) {
      this.pendingEvictions.delete(entry.key);
      return;
    }
    try {
      await entry.run();
      if (this.pendingEvictions.get(entry.key) === entry) {
        this.pendingEvictions.delete(entry.key);
      }
    } catch (error) {
      if (this.pendingEvictions.get(entry.key) !== entry) return;
      if (Date.now() >= entry.deadlineMs) {
        this.pendingEvictions.delete(entry.key);
        return;
      }
      this.logger.error(
        `pat_shield.evict_retry_failed kind=${entry.label} code=${redisErrorCode(error)}`,
      );
      entry.nextDelayMs = Math.min(
        entry.nextDelayMs * 2,
        EVICTION_RETRY_MAX_MS,
      );
      this.armEvictionRetry(entry);
    }
  }

  private clearPendingEviction(key: string): void {
    const entry = this.pendingEvictions.get(key);
    if (entry === undefined) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    this.pendingEvictions.delete(key);
  }
}

function isPatLoopAlert(value: unknown): value is PatLoopAlert {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.patId === 'string' &&
    typeof candidate.tokenPrefix === 'string' &&
    typeof candidate.errorCode === 'string' &&
    typeof candidate.route === 'string' &&
    typeof candidate.trippedAt === 'string' &&
    Number.isFinite(Date.parse(candidate.trippedAt))
  );
}

function isCachedPatAuth(value: unknown): value is CachedPatAuth {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.patId === 'string' &&
    typeof candidate.agentUserId === 'string' &&
    typeof candidate.agentHandle === 'string' &&
    typeof candidate.ownerUserId === 'string' &&
    typeof candidate.expiresAtMs === 'number'
  );
}
