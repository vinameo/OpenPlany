import type { Redis } from 'ioredis';
import type { Logger } from '@nestjs/common';
import {
  RedisConnectionLifecycle,
  buildRedisClientOptions,
  createRedisClient,
  REDIS_COMMAND_TIMEOUT_MS,
  REDIS_CONNECT_TIMEOUT_MS,
  REDIS_MAX_RETRIES_PER_REQUEST,
} from './redis.module.js';

describe('RedisModule lifecycle and timeouts', () => {
  it('configures the explicit connect/command timeouts and retry cap from the design', () => {
    const options = buildRedisClientOptions();

    expect(options.connectTimeout).toBe(2000);
    expect(options.commandTimeout).toBe(1000);
    expect(options.maxRetriesPerRequest).toBe(1);
    // L8: the literal spec values, independent of the exported constants.
    expect(REDIS_CONNECT_TIMEOUT_MS).toBe(2000);
    expect(REDIS_COMMAND_TIMEOUT_MS).toBe(1000);
    expect(REDIS_MAX_RETRIES_PER_REQUEST).toBe(1);
    expect(options.retryStrategy(1)).toBeGreaterThan(0);
    expect(options.retryStrategy(100)).toBeLessThanOrEqual(2000);
  });

  it('pings on startup and quits cleanly once on module destroy/application shutdown', async () => {
    const calls: string[] = [];
    const fakeClient = {
      ping: async () => {
        calls.push('ping');
        return 'PONG';
      },
      quit: async () => {
        calls.push('quit');
        return 'OK';
      },
      disconnect: () => {
        calls.push('disconnect');
      },
    } as unknown as Redis;
    const lifecycle = new RedisConnectionLifecycle(fakeClient);

    await lifecycle.onModuleInit();
    await lifecycle.onModuleDestroy();
    await lifecycle.onApplicationShutdown();

    expect(calls).toEqual(['ping', 'quit']);
  });

  it('never throws when Redis is unreachable at startup and disconnects if quit fails', async () => {
    const calls: string[] = [];
    const fakeClient = {
      ping: async () => {
        calls.push('ping');
        throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
      },
      quit: async () => {
        calls.push('quit');
        throw new Error('already closed');
      },
      disconnect: () => {
        calls.push('disconnect');
      },
    } as unknown as Redis;
    const lifecycle = new RedisConnectionLifecycle(fakeClient);

    await expect(lifecycle.onModuleInit()).resolves.toBeUndefined();
    await expect(lifecycle.onModuleDestroy()).resolves.toBeUndefined();
    expect(calls).toEqual(['ping', 'quit', 'disconnect']);
  });

  it('createRedisClient wires an error listener so connection errors never crash the process', () => {
    const client = createRedisClient('redis://127.0.0.1:1', {
      warn: () => undefined,
    } as unknown as Logger);
    try {
      expect(client.listenerCount('error')).toBeGreaterThan(0);
    } finally {
      client.disconnect();
    }
  });
});
