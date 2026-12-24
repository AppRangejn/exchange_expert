import { Logger } from '@nestjs/common';
import Redis from 'ioredis';

const logger = new Logger('Redis');

// One line when a connection is lost and one when it is back. Without an 'error'
// listener ioredis prints plain text on every attempt to reconnect
export function logConnection(client: Redis, name: string): void {
  let lost = false;
  client.on('error', (err: Error) => {
    if (lost) return;
    lost = true;
    logger.warn({ message: 'redis connection lost', client: name, error: err.message });
  });
  client.on('ready', () => {
    if (!lost) return;
    lost = false;
    logger.log({ message: 'redis connection is back', client: name });
  });
}
