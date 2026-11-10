import { Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { config } from './config';

/**
 * Shim de core/redis.service.ts: só o cliente usado por `RateLimitService`, com o mesmo prefixo do Laravel
 * (`REDIS_KEY_PREFIX`), de modo que as janelas de limite sejam as mesmas nos dois lados. Conecta no primeiro uso.
 * Comandos emitidos antes da conexão ficam na fila; `commandTimeout` limita a espera quando o Redis está fora.
 */
@Injectable()
export class RedisService {
  private readonly log = new Logger('Redis');
  private instance?: Redis;

  get client(): Redis {
    if (!this.instance) {
      const { REDIS_URL, REDIS_KEY_PREFIX } = config();
      this.instance = new Redis(REDIS_URL, { keyPrefix: REDIS_KEY_PREFIX, maxRetriesPerRequest: 1, commandTimeout: 2000 });
      this.instance.on('error', (error) => this.log.warn(`Redis indisponível: ${error.message}`));
    }
    return this.instance;
  }

  onApplicationShutdown() {
    this.instance?.disconnect();
  }
}
