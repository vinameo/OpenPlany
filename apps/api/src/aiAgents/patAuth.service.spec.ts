import { HttpStatus } from '@nestjs/common';
import { FakeClock } from '../../test/fakes/authFakes.js';
import { createHash } from 'node:crypto';
import { ApiException } from '../common/apiException.js';
import {
  agentLoopDetectedError,
  PatAuthService,
  patRateLimitedError,
} from './patAuth.service.js';
import {
  type CachedPatAuth,
  PatRedisShieldService,
} from './patRedisShield.service.js';
import {
  PatAuthRepository,
  type PatHeartbeatRecord,
} from './repositories/patAuth.repository.js';

const NOW = new Date('2026-12-15T10:00:00.000Z');
const RAW_TOKEN = `op_pat_${'a'.repeat(43)}`;
const TOKEN_HASH = createHash('sha256').update(RAW_TOKEN, 'utf8').digest('hex');
const AUTH: CachedPatAuth = {
  patId: '11111111-1111-4111-8111-111111111111',
  agentUserId: '22222222-2222-4222-8222-222222222222',
  agentHandle: 'binh.coder-1',
  ownerUserId: '33333333-3333-4333-8333-333333333333',
  expiresAtMs: NOW.getTime() + 60 * 60 * 1000,
};

class StubPatAuthRepository extends PatAuthRepository {
  verified: CachedPatAuth | null = AUTH;
  findCalls: { tokenHash: string; now: Date }[] = [];
  heartbeats: PatHeartbeatRecord[] = [];

  async findVerifiablePatByHash(
    tokenHash: string,
    now: Date,
  ): Promise<CachedPatAuth | null> {
    this.findCalls.push({ tokenHash, now });
    return this.verified;
  }

  async recordHeartbeat(record: PatHeartbeatRecord): Promise<void> {
    this.heartbeats.push(record);
  }
}

interface ShieldFake {
  getCachedAuth: ReturnType<typeof vi.fn>;
  getEvictionEpoch: ReturnType<typeof vi.fn>;
  cachePatAuth: ReturnType<typeof vi.fn>;
  evictPat: ReturnType<typeof vi.fn>;
  hasPendingEvictions: ReturnType<typeof vi.fn>;
  getLoopCooldownSeconds: ReturnType<typeof vi.fn>;
  consumeRateLimit: ReturnType<typeof vi.fn>;
  recordHeartbeat: ReturnType<typeof vi.fn>;
}

function makeShield(overrides: Partial<ShieldFake> = {}): {
  shield: ShieldFake;
  service: PatRedisShieldService;
} {
  const shield: ShieldFake = {
    getCachedAuth: vi.fn(async () => AUTH),
    getEvictionEpoch: vi.fn(async () => '0'),
    cachePatAuth: vi.fn(async () => true),
    evictPat: vi.fn(async () => undefined),
    hasPendingEvictions: vi.fn(() => false),
    getLoopCooldownSeconds: vi.fn(async () => null),
    consumeRateLimit: vi.fn(async () => ({
      allowed: true,
      retryAfterSeconds: 0,
    })),
    recordHeartbeat: vi.fn(async () => false),
    ...overrides,
  };
  return {
    shield,
    service: shield as unknown as PatRedisShieldService,
  };
}

function makeService(
  shield: PatRedisShieldService,
  repository = new StubPatAuthRepository(),
  clock = new FakeClock(NOW),
): { service: PatAuthService; repository: StubPatAuthRepository } {
  return {
    service: new PatAuthService(shield, repository, clock),
    repository,
  };
}

describe('PatAuthService cache, rate limit, heartbeat and fallback', () => {
  it('TC02: falls back to live PostgreSQL verification when Redis throws and never fails open', async () => {
    const failing = () =>
      Promise.reject(
        Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }),
      );
    const { shield, service: shieldService } = makeShield({
      getCachedAuth: vi.fn(failing),
      getEvictionEpoch: vi.fn(failing),
      cachePatAuth: vi.fn(failing),
      getLoopCooldownSeconds: vi.fn(failing),
      consumeRateLimit: vi.fn(failing),
      recordHeartbeat: vi.fn(failing),
      evictPat: vi.fn(async () => undefined),
    });
    const { service, repository } = makeService(shieldService);

    const ok = await service.authenticate(RAW_TOKEN, {
      ip: '203.0.113.7',
      requestId: 'req-1',
    });
    expect(ok).toEqual({ kind: 'ok', tokenHash: TOKEN_HASH, auth: AUTH });
    expect(repository.findCalls).toHaveLength(1);
    expect(repository.findCalls[0]!.tokenHash).toBe(TOKEN_HASH);
    expect(repository.heartbeats).toHaveLength(0);
    expect(shield.getCachedAuth).toHaveBeenCalledWith(TOKEN_HASH);
    expect(shield.getEvictionEpoch).toHaveBeenCalled();
    expect(shield.cachePatAuth).not.toHaveBeenCalled();
    expect(shield.consumeRateLimit).toHaveBeenCalledWith(AUTH.patId, NOW);

    repository.verified = null;
    const revoked = await service.authenticate(RAW_TOKEN, {
      requestId: 'req-2',
    });
    expect(revoked).toEqual({ kind: 'invalid' });
  });

  it('returns the cached identity without hitting PostgreSQL until expiry', async () => {
    const { service: shieldService } = makeShield();
    const { service, repository } = makeService(shieldService);

    const result = await service.authenticate(RAW_TOKEN);
    expect(result).toEqual({ kind: 'ok', tokenHash: TOKEN_HASH, auth: AUTH });
    expect(repository.findCalls).toHaveLength(0);
  });

  it('TC02: verifies a cached hit in PostgreSQL and skips caching while an eviction retry is pending', async () => {
    const { shield, service: shieldService } = makeShield({
      hasPendingEvictions: vi.fn(() => true),
    });
    const { service, repository } = makeService(shieldService);

    const result = await service.authenticate(RAW_TOKEN);
    expect(result).toEqual({ kind: 'ok', tokenHash: TOKEN_HASH, auth: AUTH });
    expect(shield.getCachedAuth).toHaveBeenCalledWith(TOKEN_HASH);
    expect(repository.findCalls).toHaveLength(1);
    expect(shield.cachePatAuth).not.toHaveBeenCalled();
  });

  it('re-verifies and evicts an expired cached auth entry', async () => {
    const expired = { ...AUTH, expiresAtMs: NOW.getTime() - 1 };
    const { shield, service: shieldService } = makeShield({
      getCachedAuth: vi.fn(async () => expired),
    });
    const { service, repository } = makeService(shieldService);

    const result = await service.authenticate(RAW_TOKEN);
    expect(result).toEqual({ kind: 'ok', tokenHash: TOKEN_HASH, auth: AUTH });
    expect(shield.evictPat).toHaveBeenCalledWith({
      patId: expired.patId,
      tokenHash: TOKEN_HASH,
      agentUserId: expired.agentUserId,
      ownerUserId: expired.ownerUserId,
    });
    expect(repository.findCalls).toHaveLength(1);
  });

  it('TC03: returns rate_limited with Retry-After seconds and skips heartbeat on the 121st call', async () => {
    const { shield, service: shieldService } = makeShield({
      consumeRateLimit: vi.fn(async () => ({
        allowed: false,
        retryAfterSeconds: 42,
      })),
    });
    const { service, repository } = makeService(shieldService);

    const result = await service.authenticate(RAW_TOKEN);
    expect(result).toEqual({ kind: 'rate_limited', retryAfterSeconds: 42 });
    expect(shield.recordHeartbeat).not.toHaveBeenCalled();
    expect(repository.heartbeats).toHaveLength(0);

    const error = patRateLimitedError(42);
    expect(error).toBeInstanceOf(ApiException);
    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.code).toBe('PAT_RATE_LIMITED');
    expect(error.retryAfterSeconds).toBe(42);
    expect(error.messageRef).toEqual({
      key: 'agentPat:errors.patRateLimited',
      params: { seconds: 42 },
    });
  });

  it('TC11: returns loop_tripped with the remaining cooldown before touching the rate limiter', async () => {
    const { shield, service: shieldService } = makeShield({
      getLoopCooldownSeconds: vi.fn(async () => 43),
    });
    const { service, repository } = makeService(shieldService);

    const result = await service.authenticate(RAW_TOKEN);
    expect(result).toEqual({ kind: 'loop_tripped', retryAfterSeconds: 43 });
    expect(shield.consumeRateLimit).not.toHaveBeenCalled();
    expect(shield.recordHeartbeat).not.toHaveBeenCalled();
    expect(repository.heartbeats).toHaveLength(0);

    const error = agentLoopDetectedError(43);
    expect(error).toBeInstanceOf(ApiException);
    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.code).toBe('AGENT_LOOP_DETECTED');
    expect(error.retryAfterSeconds).toBe(43);
    expect(error.messageRef).toEqual({
      key: 'agentPat:errors.agentLoopDetected',
      params: { seconds: 43 },
    });
  });

  it('TC05: flushes last_used_at/last_active only when the 60s Redis NX gate grants the flush', async () => {
    let heartbeatCalls = 0;
    const { shield, service: shieldService } = makeShield({
      recordHeartbeat: vi.fn(async () => {
        heartbeatCalls += 1;
        return heartbeatCalls === 1;
      }),
    });
    const { service, repository } = makeService(shieldService);

    await service.authenticate(RAW_TOKEN, { ip: '203.0.113.7' });
    await service.authenticate(RAW_TOKEN, { ip: '203.0.113.7' });
    expect(shield.recordHeartbeat).toHaveBeenCalledTimes(2);
    expect(repository.heartbeats).toEqual([
      {
        patId: AUTH.patId,
        agentUserId: AUTH.agentUserId,
        at: NOW,
        ip: '203.0.113.7',
      },
    ]);
  });

  it('rejects malformed tokens before touching Redis or PostgreSQL', async () => {
    const { shield, service: shieldService } = makeShield();
    const { service, repository } = makeService(shieldService);

    for (const bad of [
      'Basic abc',
      'op_pat_short',
      `${RAW_TOKEN}x`,
      'op_pat_invalid',
    ]) {
      expect(await service.authenticate(bad)).toEqual({ kind: 'invalid' });
    }
    expect(shield.getCachedAuth).not.toHaveBeenCalled();
    expect(repository.findCalls).toHaveLength(0);
  });

  it('caches a successful PostgreSQL verification with the exact 300s metadata shape', async () => {
    const { shield, service: shieldService } = makeShield({
      getCachedAuth: vi.fn(async () => null),
    });
    const { service } = makeService(shieldService);

    await service.authenticate(RAW_TOKEN);
    expect(shield.cachePatAuth).toHaveBeenCalledWith({
      tokenHash: TOKEN_HASH,
      auth: AUTH,
      expectedEpoch: '0',
    });
  });

  it('reads the eviction epoch before the PostgreSQL verification and rejects a stale verification', async () => {
    const events: string[] = [];
    const staleEpoch = makeShield({
      getCachedAuth: vi.fn(async () => null),
      getEvictionEpoch: vi.fn(async () => {
        events.push('epoch');
        return '4';
      }),
      cachePatAuth: vi.fn(async (params: { expectedEpoch: string }) => {
        events.push(`cache:${params.expectedEpoch}`);
        return false;
      }),
    });
    const repository = new StubPatAuthRepository();
    const original = repository.findVerifiablePatByHash.bind(repository);
    repository.findVerifiablePatByHash = async (tokenHash, now) => {
      events.push('db');
      return original(tokenHash, now);
    };
    const service = new PatAuthService(
      staleEpoch.shield as unknown as PatRedisShieldService,
      repository,
      new FakeClock(NOW),
    );

    const result = await service.authenticate(RAW_TOKEN);
    expect(result).toEqual({ kind: 'ok', tokenHash: TOKEN_HASH, auth: AUTH });
    expect(events).toEqual(['epoch', 'db', 'cache:4']);
  });
});
