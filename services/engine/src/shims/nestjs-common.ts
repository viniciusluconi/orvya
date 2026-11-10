// Substitui @nestjs/common nos arquivos copiados do original: sem contêiner de injeção, os serviços são montados
// em src/court/runtime.ts; `Injectable` não faz nada e `Logger` escreve no stdout/stderr do contêiner.
export const Injectable = (): ClassDecorator => (target) => target;

type Level = 'log' | 'warn' | 'error' | 'debug';

export class Logger {
  constructor(private readonly context = 'Engine') {}

  private write(level: Level, message: unknown) {
    const text = typeof message === 'string' ? message : message instanceof Error ? message.stack ?? message.message : JSON.stringify(message);
    const line = `[${this.context}] ${text}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else if (level === 'debug') console.debug(line);
    else console.log(line);
  }

  log(message: unknown) { this.write('log', message); }
  warn(message: unknown) { this.write('warn', message); }
  error(message: unknown) { this.write('error', message); }
  debug(message: unknown) { this.write('debug', message); }
  verbose(message: unknown) { this.write('debug', message); }
}

export interface OnApplicationShutdown {
  onApplicationShutdown(signal?: string): unknown;
}
export interface OnModuleInit {
  onModuleInit(): unknown;
}
export interface OnModuleDestroy {
  onModuleDestroy(): unknown;
}
