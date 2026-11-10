import { Injectable, Logger } from '@nestjs/common';
import { config } from './config';
import { AppError, Errors } from './errors';
import { RedisService } from './redis.service';

@Injectable()
export class RateLimitService {
  private readonly log = new Logger('RateLimit');
  constructor(private readonly redis: RedisService) {}

  /**
   * Janela fixa: lança 429 ao exceder `max` em `windowSec`.
   * Sem Redis não há contagem: responde 503 em vez de liberar a rota (nunca falha aberto).
   */
  async hit(key: string, max: number, windowSec: number) {
    // Testes automatizados compartilham IP/Redis: o limite por IP não se aplica em NODE_ENV=test (o bloqueio por conta continua ativo).
    if (key.includes(':ip:')) {
      if (config().NODE_ENV === 'test') return 0;
      const ip = key.slice(key.indexOf(':ip:') + 4).replace(/^::ffff:/, '');
      if (config().RATE_LIMIT_EXEMPT_IPS.split(',').map((x) => x.trim()).includes(ip)) return 0;
    }
    const k = `rl:${key}`;
    // Uma queda entre INCR e EXPIRE deixava a chave sem prazo e bloqueava
    // permanentemente a ação. O script também recupera contadores legados órfãos.
    let n: number;
    try {
      n = Number(await this.redis.client.eval(`
        local n = redis.call('INCR', KEYS[1])
        if n == 1 or redis.call('TTL', KEYS[1]) < 0 then
          redis.call('EXPIRE', KEYS[1], ARGV[1])
        end
        return n
      `, 1, k, windowSec));
    } catch (error) {
      this.log.warn(`Limite indisponível: ${(error as Error).message}`);
      throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Serviço temporariamente indisponível. Tente novamente em instantes.');
    }
    if (n > max) throw Errors.rateLimited();
    return n;
  }

  reset(key: string) {
    return this.redis.client.del(`rl:${key}`);
  }

  /** Remove todas as janelas cujo nome começa com `prefix` (SCAN, sem KEYS). Devolve quantas apagou. */
  async resetPrefix(prefix: string) {
    if (/[*?[\]\\]/.test(prefix)) throw new Error('Prefixo de limite inválido');
    let cursor = '0';
    let removed = 0;
    do {
      const [next, keys] = await this.redis.client.scan(cursor, 'MATCH', `rl:${prefix}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length) removed += await this.redis.client.del(...keys);
    } while (cursor !== '0');
    return removed;
  }
}
