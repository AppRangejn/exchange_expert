import { LoggerService } from '@nestjs/common';
import { currentTraceId } from './trace-context';

/**
 * One JSON object per line, so logs can be searched by any field.
 * Used for all Nest logs, ours and the framework's.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly service: string,
    private readonly write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  ) {}

  log(message: unknown, ...params: unknown[]) {
    this.print('info', message, params);
  }

  warn(message: unknown, ...params: unknown[]) {
    this.print('warn', message, params);
  }

  error(message: unknown, ...params: unknown[]) {
    this.print('error', message, params);
  }

  debug(message: unknown, ...params: unknown[]) {
    this.print('debug', message, params);
  }

  // Nest passes the context last, and for errors the stack before it
  private print(level: string, message: unknown, params: unknown[]) {
    const context = params.length ? params[params.length - 1] : undefined;
    const stack = params.length > 1 ? params[0] : undefined;
    let fields: object;
    if (message instanceof Error) {
      fields = { message: message.message, stack: message.stack };
    } else if (typeof message === 'object' && message !== null) {
      fields = message;
    } else {
      fields = { message: String(message) };
    }
    this.write(
      JSON.stringify({
        time: new Date().toISOString(),
        level,
        service: this.service,
        instance: process.env.INSTANCE_ID,
        context,
        traceId: currentTraceId(),
        stack,
        ...fields, // a traceId given explicitly wins (background jobs)
      }),
    );
  }
}
