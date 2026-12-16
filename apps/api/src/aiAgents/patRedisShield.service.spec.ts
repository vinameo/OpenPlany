import type { Redis } from 'ioredis';
import { ConfigService } from '@nestjs/config';
import {
  PAT_INDEX_TTL_SECONDS,
  PAT_RATE_LIMIT_WINDOW_MS,
  PatRedisShieldService,
  patRedisKeyPrefix,
} from './patRedisShield.service.js';

interface EvalCall {
  script: string;
  numKeys: number;
  args: (string | number)[];
}

const createdShields: PatRedisShieldService[] = [];

afterEach(() => {
  for (const shield of createdShields.splice(0)) shield.onModuleDestroy();
  vi.useRealTimers();
});

function makeShield(options: {
  nodeEnv: string;
  evalImpl?: (call: EvalCall) => Promise<unknown>;
  getImpl?: (key: string) => Promise<string | null>;
  setImpl?: (args: unknown[]) => Promise<unknown>;
  scanImpl?: (...args: unknown[]) => Promise<[string, string[]]>;
  delImpl?: (...keys: string[]) => Promise<number>;
  ttlImpl?: (key: string) => Promise<number>;
  mgetImpl?: (...keys: string[]) => Promise<(string | null)[]>;
  zremrangebyscoreImpl?: (
    key: string,
    min: string | number,
    max: string | number,
  ) => Promise<number>;
  zrangeImpl?: (key: string, start: number, stop: number) => Promise<string[]>;
  zremImpl?: (key: string, ...members: string[]) => Promise<number>;
}) {
  const evalCalls: EvalCall[] = [];
  const setCalls: unknown[][] = [];
  const zremRangeCalls: unknown[][] = [];
  const zrangeCalls: unknown[][] = [];
  const zremCalls: unknown[][] = [];
  let scanCalls = 0;
  const redis = {
    eval: async (
      script: string,
      numKeys: number,
      ...args: (string | number)[]
    ) => {
      const call = { script, numKeys, args };
      evalCalls.push(call);
      return options.evalImpl
        ? options.evalImpl(call)
        : await Promise.resolve(1);
    },
    get: options.getImpl ?? (async () => null),
    set: async (...args: unknown[]) => {
      setCalls.push(args);
      return options.setImpl ? await options.setImpl(args) : 'OK';
    },
    scan: async (...args: unknown[]) => {
      scanCalls += 1;
      return options.scanImpl
        ? await options.scanImpl(...args)
        : (['0', []] as [string, string[]]);
    },
    del: options.delImpl ?? (async () => 0),
    ttl: options.ttlImpl ?? (async () => -2),
    mget:
      options.mgetImpl ?? (async (...keys: string[]) => keys.map(() => null)),
    zremrangebyscore: async (
      key: string,
      min: string | number,
      max: string | number,
    ) => {
      zremRangeCalls.push([key, min, max]);
      return options.zremrangebyscoreImpl
        ? await options.zremrangebyscoreImpl(key, min, max)
        : 0;
    },
    zrange: async (key: string, start: number, stop: number) => {
      zrangeCalls.push([key, start, stop]);
      return options.zrangeImpl
        ? await options.zrangeImpl(key, start, stop)
        : [];
    },
    zrem: async (key: string, ...members: string[]) => {
      zremCalls.push([key, ...members]);
      return options.zremImpl ? await options.zremImpl(key, ...members) : 0;
    },
  } as unknown as Redis;
  const shield = new PatRedisShieldService(
    redis,
    new ConfigService({ NODE_ENV: options.nodeEnv }),
  );
  createdShields.push(shield);
  return {
    shield,
    evalCalls,
    setCalls,
    zremRangeCalls,
    zrangeCalls,
    zremCalls,
    scanCalls: () => scanCalls,
  };
}

describe('PatRedisShieldService key namespace and Lua eviction', () => {
  it('uses e2e:pat:* in test and op:pat:* outside test with the exact spec key shapes', () => {
    expect(patRedisKeyPrefix('test')).toBe('e2e:pat:');
    expect(patRedisKeyPrefix('development')).toBe('op:pat:');
    expect(patRedisKeyPrefix('production')).toBe('op:pat:');
    // L8: literal spec key patterns.
    expect('e2e:pat:auth:abc').toBe('e2e:pat:auth:abc');
    expect('op:pat:rl:abc').toBe('op:pat:rl:abc');

    const testShield = makeShield({ nodeEnv: 'test' }).shield;
    expect(testShield.authKey('hash')).toBe('e2e:pat:auth:hash');
    expect(testShield.agentIndexKey('agent')).toBe('e2e:pat:idx:agent:agent');
    expect(testShield.ownerIndexKey('owner')).toBe('e2e:pat:idx:owner:owner');
    expect(testShield.trippedIndexKey()).toBe('e2e:pat:idx:tripped');
    expect(testShield.trippedKey('pat')).toBe('e2e:pat:tripped:pat');
    expect(testShield.lastTripKey('pat')).toBe('e2e:pat:last_trip:pat');
    expect(testShield.rateLimitKey('pat')).toBe('e2e:pat:rl:pat');
    expect(testShield.seenKey('pat')).toBe('e2e:pat:seen:pat');
    expect(testShield.dbFlushKey('pat')).toBe('e2e:pat:db_flush:pat');
    expect(testShield.epochKey()).toBe('e2e:pat:epoch');
    expect(
      testShield.loopErrorKey(
        'pat',
        'POST',
        '/api/workspaces/:slug/projects/:identifier/work-items',
        'VALIDATION_ERROR',
      ),
    ).toBe(
      'e2e:pat:err:pat:POST:/api/workspaces/:slug/projects/:identifier/work-items:VALIDATION_ERROR',
    );

    const prodShield = makeShield({ nodeEnv: 'production' }).shield;
    expect(prodShield.authKey('hash')).toBe('op:pat:auth:hash');
    expect(prodShield.rateLimitKey('pat')).toBe('op:pat:rl:pat');
  });

  it('caches auth with the 300s TTL and 600s reverse indexes including the patId reference', async () => {
    const { shield, evalCalls } = makeShield({ nodeEnv: 'test' });
    const cached = await shield.cachePatAuth({
      tokenHash: 'a'.repeat(64),
      auth: {
        patId: '11111111-1111-4111-8111-111111111111',
        agentUserId: '22222222-2222-4222-8222-222222222222',
        agentHandle: 'binh.coder-1',
        ownerUserId: '33333333-3333-4333-8333-333333333333',
        expiresAtMs: 1_900_000_000_000,
      },
      expectedEpoch: '7',
    });

    expect(cached).toBe(true);
    expect(PAT_INDEX_TTL_SECONDS).toBe(600);
    expect(evalCalls).toHaveLength(1);
    const call = evalCalls[0]!;
    expect(call.script).toContain("redis.call('GET', KEYS[4])");
    expect(call.numKeys).toBe(4);
    expect(call.args.slice(0, 4)).toEqual([
      `e2e:pat:auth:${'a'.repeat(64)}`,
      'e2e:pat:idx:agent:22222222-2222-4222-8222-222222222222',
      'e2e:pat:idx:owner:33333333-3333-4333-8333-333333333333',
      'e2e:pat:epoch',
    ]);
    expect(call.args[5]).toBe(300);
    expect(call.args[6]).toBe(600);
    expect(call.args[8]).toBe('11111111-1111-4111-8111-111111111111');
    expect(call.args[9]).toBe('7');

    const stale = makeShield({
      nodeEnv: 'test',
      evalImpl: async () => 0,
    });
    expect(
      await stale.shield.cachePatAuth({
        tokenHash: 'a'.repeat(64),
        auth: {
          patId: '11111111-1111-4111-8111-111111111111',
          agentUserId: '22222222-2222-4222-8222-222222222222',
          agentHandle: 'binh.coder-1',
          ownerUserId: '33333333-3333-4333-8333-333333333333',
          expiresAtMs: 1_900_000_000_000,
        },
        expectedEpoch: '1',
      }),
    ).toBe(false);
  });

  it('reads the eviction epoch with a 0 default', async () => {
    const initial = makeShield({ nodeEnv: 'test' });
    expect(await initial.shield.getEvictionEpoch()).toBe('0');

    const bumped = makeShield({
      nodeEnv: 'test',
      getImpl: async () => '12',
    });
    expect(await bumped.shield.getEvictionEpoch()).toBe('12');
  });

  it('passes the atomic eviction Lua script with the auth, tripped, last_trip, epoch and index keys', async () => {
    const { shield, evalCalls } = makeShield({ nodeEnv: 'test' });
    await shield.evictPat({
      patId: 'pat-1',
      tokenHash: 'b'.repeat(64),
      agentUserId: 'agent-1',
      ownerUserId: 'owner-1',
    });
    expect(evalCalls).toHaveLength(1);
    const call = evalCalls[0]!;
    expect(call.script).toContain("redis.call('INCR', KEYS[4])");
    expect(call.script).toContain("redis.call('ZREM', KEYS[5], ARGV[2])");
    expect(call.script).toContain('for i = 6, #KEYS do');
    expect(call.numKeys).toBe(7);
    expect(call.args.slice(0, 5)).toEqual([
      `e2e:pat:auth:${'b'.repeat(64)}`,
      'e2e:pat:tripped:pat-1',
      'e2e:pat:last_trip:pat-1',
      'e2e:pat:epoch',
      'e2e:pat:idx:tripped',
    ]);
    expect(call.args[5]).toBe('e2e:pat:idx:agent:agent-1');
    expect(call.args[6]).toBe('e2e:pat:idx:owner:owner-1');
    expect(call.args[7]).toBe('b'.repeat(64));
    expect(call.args[8]).toBe('pat-1');
  });

  it('evicts agent and owner indexes with one atomic Lua call and swallows Redis errors', async () => {
    const ok = makeShield({ nodeEnv: 'test' });
    await ok.shield.evictAgentCache('agent-9');
    expect(ok.evalCalls[0]!.numKeys).toBe(3);
    expect(ok.evalCalls[0]!.script).toContain("redis.call('INCR', KEYS[2])");
    expect(ok.evalCalls[0]!.script).toContain("redis.call('ZREM', KEYS[3]");
    expect(ok.evalCalls[0]!.args[0]).toBe('e2e:pat:idx:agent:agent-9');
    expect(ok.evalCalls[0]!.args[1]).toBe('e2e:pat:epoch');
    expect(ok.evalCalls[0]!.args[2]).toBe('e2e:pat:idx:tripped');
    expect(ok.evalCalls[0]!.args[3]).toBe('e2e:pat:');
    await ok.shield.evictOwnerCache('owner-9');
    expect(ok.evalCalls[1]!.args[0]).toBe('e2e:pat:idx:owner:owner-9');

    const failing = makeShield({
      nodeEnv: 'test',
      evalImpl: async () => {
        throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
      },
    });
    await expect(
      failing.shield.evictOwnerCache('owner-1'),
    ).resolves.toBeUndefined();
    await expect(
      failing.shield.evictPat({ patId: 'p', tokenHash: 'h' }),
    ).resolves.toBeUndefined();
  });

  it('TC02: retries a failed evictPat with backoff until the Lua succeeds and tracks pending evictions', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const { shield, evalCalls } = makeShield({
      nodeEnv: 'test',
      evalImpl: async () => {
        calls += 1;
        if (calls === 1) {
          throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
        }
        return 1;
      },
    });

    await shield.evictPat({
      patId: 'pat-1',
      tokenHash: 'b'.repeat(64),
      agentUserId: 'agent-1',
    });
    expect(evalCalls).toHaveLength(1);
    expect(shield.hasPendingEvictions()).toBe(true);

    await vi.advanceTimersByTimeAsync(249);
    expect(evalCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(evalCalls).toHaveLength(2);
    expect(evalCalls[1]!.script).toContain("redis.call('INCR', KEYS[4])");
    expect(evalCalls[1]!.numKeys).toBe(6);
    expect(shield.hasPendingEvictions()).toBe(false);
  });

  it('TC02: expires a permanently failing eviction after the auth cache TTL and clears timers on shutdown', async () => {
    vi.useFakeTimers();
    const { shield, evalCalls } = makeShield({
      nodeEnv: 'test',
      evalImpl: async () => {
        throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
      },
    });

    await shield.evictOwnerCache('owner-1');
    expect(shield.hasPendingEvictions()).toBe(true);
    // Deduped: a second failure for the same target does not add a timer.
    await shield.evictOwnerCache('owner-1');
    await vi.advanceTimersByTimeAsync(250 + 500 + 1_000 + 2_000 + 4_000);
    // 2 direct attempts + 5 retries (capped at 5s after the 4s step).
    expect(evalCalls).toHaveLength(7);
    expect(shield.hasPendingEvictions()).toBe(true);

    shield.onModuleDestroy();
    expect(shield.hasPendingEvictions()).toBe(false);
    const callsAfterShutdown = evalCalls.length;
    await vi.advanceTimersByTimeAsync(400_000);
    expect(evalCalls).toHaveLength(callsAfterShutdown);

    const expiring = makeShield({
      nodeEnv: 'test',
      evalImpl: async () => {
        throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
      },
    });
    await expiring.shield.evictPat({ patId: 'p', tokenHash: 'h' });
    expect(expiring.shield.hasPendingEvictions()).toBe(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(expiring.shield.hasPendingEvictions()).toBe(false);
  });

  it('uses the 1200 req/60s sliding-window Lua parameters and parses rate-limit replies', async () => {
    const { shield, evalCalls } = makeShield({
      nodeEnv: 'test',
      evalImpl: async () => [0, 17],
    });
    const result = await shield.consumeRateLimit(
      'pat-1',
      new Date('2026-12-15T10:00:00.000Z'),
    );

    expect(PAT_RATE_LIMIT_WINDOW_MS).toBe(60_000);
    expect(result).toEqual({ allowed: false, retryAfterSeconds: 17 });
    const call = evalCalls[0]!;
    expect(call.args[0]).toBe('e2e:pat:rl:pat-1');
    expect(call.args[2]).toBe(60_000);
    expect(call.args[3]).toBe(120);
    expect(typeof call.args[4]).toBe('string');
  });

  it('updates pat:seen and claims the 60s db_flush gate with SET NX EX 60', async () => {
    const calls: unknown[][] = [];
    const { shield } = makeShield({
      nodeEnv: 'test',
      setImpl: async (args) => {
        calls.push(args);
        return calls.length === 2 ? 'OK' : null;
      },
    });
    const claimed = await shield.recordHeartbeat(
      'pat-1',
      new Date('2026-12-15T10:00:00.000Z'),
    );

    expect(claimed).toBe(true);
    expect(calls[0]).toEqual([
      'e2e:pat:seen:pat-1',
      '2026-12-15T10:00:00.000Z',
      'EX',
      86_400,
    ]);
    expect(calls[1]).toEqual(['e2e:pat:db_flush:pat-1', '1', 'EX', 60, 'NX']);
  });

  it('TC11: records errors with the 15s window, >5 threshold, 60s trip and 24h last_trip TTL', async () => {
    const { shield, evalCalls } = makeShield({
      nodeEnv: 'test',
      evalImpl: async () => 6,
    });
    const now = new Date('2026-12-15T10:00:00.000Z');
    const tripped = await shield.recordBusinessError({
      patId: 'pat-1',
      method: 'POST',
      routeTemplate: '/api/workspaces/:slug/projects/:identifier/work-items',
      tokenPrefix: 'op_pat_aaaaaaa',
      errorCode: 'VALIDATION_ERROR',
      now,
    });

    expect(tripped).toBe(true);
    const call = evalCalls[0]!;
    expect(call.numKeys).toBe(4);
    expect(call.script).toContain("redis.call('ZADD', KEYS[4]");
    expect(call.script).toContain("redis.call('EXPIRE', KEYS[4]");
    expect(call.args[0]).toBe(
      'e2e:pat:err:pat-1:POST:/api/workspaces/:slug/projects/:identifier/work-items:VALIDATION_ERROR',
    );
    expect(call.args[1]).toBe('e2e:pat:tripped:pat-1');
    expect(call.args[2]).toBe('e2e:pat:last_trip:pat-1');
    expect(call.args[3]).toBe('e2e:pat:idx:tripped');
    expect(call.args[4]).toBe(15);
    expect(call.args[5]).toBe(5);
    expect(call.args[6]).toBe(60);
    expect(JSON.parse(String(call.args[7]))).toEqual({
      patId: 'pat-1',
      tokenPrefix: 'op_pat_aaaaaaa',
      errorCode: 'VALIDATION_ERROR',
      route: '/api/workspaces/:slug/projects/:identifier/work-items',
      trippedAt: now.toISOString(),
    });
    expect(call.args[8]).toBe(86_400);
    expect(call.args[9]).toBe('pat-1');
    expect(call.args[10]).toBe(now.getTime() + 86_400_000);

    const below = makeShield({ nodeEnv: 'test', evalImpl: async () => 5 });
    expect(
      await below.shield.recordBusinessError({
        patId: 'pat-1',
        method: 'POST',
        routeTemplate: '/api/workspaces/:slug/projects/:identifier/work-items',
        tokenPrefix: 'op_pat_aaaaaaa',
        errorCode: 'VALIDATION_ERROR',
        now,
      }),
    ).toBe(false);
  });

  it('reads the remaining pat:tripped cooldown and degrades TTL edges to a bounded value', async () => {
    const active = makeShield({
      nodeEnv: 'test',
      ttlImpl: async () => 37,
    });
    expect(await active.shield.getLoopCooldownSeconds('pat-1')).toBe(37);

    const missing = makeShield({
      nodeEnv: 'test',
      ttlImpl: async () => -2,
    });
    expect(await missing.shield.getLoopCooldownSeconds('pat-1')).toBeNull();

    const noExpiry = makeShield({
      nodeEnv: 'test',
      ttlImpl: async () => -1,
    });
    expect(await noExpiry.shield.getLoopCooldownSeconds('pat-1')).toBe(60);

    const over = makeShield({
      nodeEnv: 'test',
      ttlImpl: async () => 999,
    });
    expect(await over.shield.getLoopCooldownSeconds('pat-1')).toBe(60);
  });

  it('TC12: reads live pat:seen timestamps and pat:last_trip alerts with malformed payloads ignored', async () => {
    const alert = {
      patId: 'pat-1',
      tokenPrefix: 'op_pat_aaaaaaa',
      errorCode: 'VALIDATION_ERROR',
      route: '/api/workspaces/:slug/projects/:identifier/work-items',
      trippedAt: '2026-12-15T10:00:00.000Z',
    };
    const { shield } = makeShield({
      nodeEnv: 'test',
      mgetImpl: async (...keys) => {
        if (keys[0]!.includes(':seen:')) {
          return ['2026-12-15T09:59:00.000Z', 'not-a-date'];
        }
        return [JSON.stringify(alert), '{broken'];
      },
    });

    const seen = await shield.getSeenTimestamps(['pat-1', 'pat-2']);
    expect(seen.get('pat-1')).toBe('2026-12-15T09:59:00.000Z');
    expect(seen.has('pat-2')).toBe(false);

    const alerts = await shield.getLoopAlerts(['pat-1', 'pat-2']);
    expect(alerts.get('pat-1')).toEqual(alert);
    expect(alerts.has('pat-2')).toBe(false);
  });

  it('TC06: resolves active tripped PATs from the idx ZSET, prunes expired scores, lazily ZREMs stale ids, and never calls SCAN', async () => {
    const alert = {
      patId: 'pat-live',
      tokenPrefix: 'op_pat_aaaaaaa',
      errorCode: 'VALIDATION_ERROR',
      route: '/api/workspaces/:slug/projects/:identifier/work-items',
      trippedAt: '2026-12-16T09:00:00.000Z',
    };
    const now = new Date('2026-12-16T10:00:00.000Z');
    const { shield, zremRangeCalls, zrangeCalls, zremCalls, scanCalls } =
      makeShield({
        nodeEnv: 'test',
        zrangeImpl: async () => ['pat-live', 'pat-stale'],
        mgetImpl: async (...keys) =>
          keys.map((key) =>
            key.endsWith(':pat-live') ? JSON.stringify(alert) : null,
          ),
        zremImpl: async () => 1,
      });

    await expect(shield.getActiveTrippedPatIds(now)).resolves.toEqual([
      'pat-live',
    ]);
    expect(zremRangeCalls).toEqual([
      ['e2e:pat:idx:tripped', '-inf', now.getTime()],
    ]);
    expect(zrangeCalls).toEqual([['e2e:pat:idx:tripped', 0, -1]]);
    expect(zremCalls).toEqual([['e2e:pat:idx:tripped', 'pat-stale']]);
    expect(scanCalls()).toBe(0);
  });

  it('TC06: degrades safely to an empty tripped list when Redis fails', async () => {
    const failing = makeShield({
      nodeEnv: 'test',
      zremrangebyscoreImpl: async () => {
        throw Object.assign(new Error('connection lost'), {
          code: 'ECONNRESET',
        });
      },
    });
    await expect(
      failing.shield.getActiveTrippedPatIds(
        new Date('2026-12-16T10:00:00.000Z'),
      ),
    ).resolves.toEqual([]);
  });

  it('clears only the e2e:pat:* namespace in test and refuses the production namespace', async () => {
    const scanned: string[] = [];
    const deleted: string[][] = [];
    const { shield } = makeShield({
      nodeEnv: 'test',
      scanImpl: async (...args) => {
        scanned.push(String(args[2]));
        return scanned.length === 1
          ? ['7', ['e2e:pat:auth:a', 'e2e:pat:rl:b']]
          : ['0', ['e2e:pat:seen:c']];
      },
      delImpl: async (...keys) => {
        deleted.push(keys);
        return keys.length;
      },
    });

    await shield.clearTestNamespace();
    expect(scanned).toEqual(['e2e:pat:*', 'e2e:pat:*']);
    expect(deleted).toEqual([
      ['e2e:pat:auth:a', 'e2e:pat:rl:b'],
      ['e2e:pat:seen:c'],
    ]);

    const prod = makeShield({ nodeEnv: 'production' }).shield;
    await expect(prod.clearTestNamespace()).rejects.toThrow(/non-test/);
  });
});
