import {
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

/** Injection token for the shared `ioredis` client. */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

export const REDIS_CONNECT_TIMEOUT_MS = 2000;
export const REDIS_COMMAND_TIMEOUT_MS = 1000;
export const REDIS_MAX_RETRIES_PER_REQUEST = 1;

export interface RedisClientOptions {
  connectTimeout: number;
  commandTimeout: number;
  maxRetriesPerRequest: number;
  retryStrategy: (times: number) => number;
}

/** Explicit timeouts so a Redis outage fails fast into the PostgreSQL fallback. */
export function buildRedisClientOptions(): RedisClientOptions {
  return {
    connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
    commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
    maxRetriesPerRequest: REDIS_MAX_RETRIES_PER_REQUEST,
    retryStrategy: (times: number) => Math.min(times * 200, 2000),
  };
}

/** Bounded, secret-free error code for logs (never logs the Redis URL). */
export function redisErrorCode(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return error.code;
  }
  return error instanceof Error ? error.name : 'unknown';
}

/** Creates the `ioredis` client used by every PAT-shield feature. */
export function createRedisClient(
  url: string,
  logger: Logger = new Logger('RedisModule'),
): Redis {
  const client = new Redis(url, buildRedisClientOptions());
  client.on('error', (error: unknown) => {
    logger.warn(`redis.error code=${redisErrorCode(error)}`);
  });
  return client;
}

/**
 * Connects once on startup and closes the connection cleanly on shutdown
 * (`S4`, `S8`). An unreachable Redis never stops the app from booting: the
 * PAT shield degrades to PostgreSQL verification instead.
 */
@Injectable()
export class RedisConnectionLifecycle
  implements OnModuleInit, OnModuleDestroy, OnApplicationShutdown
{
  private readonly logger = new Logger(RedisConnectionLifecycle.name);
  private closed = false;

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.client.ping();
    } catch (error) {
      this.logger.warn(
        `redis.initial_ping_failed code=${redisErrorCode(error)}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }

  private async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.client.quit();
    } catch (error) {
      this.logger.warn(
        `redis.shutdown_quit_failed code=${redisErrorCode(error)}`,
      );
      this.client.disconnect();
    }
  }
}

@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Redis =>
        createRedisClient(config.getOrThrow<string>('REDIS_URL')),
    },
    RedisConnectionLifecycle,
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}
