import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { JsonLogger } from './logging/json-logger';

async function bootstrap() {
  const logger = new JsonLogger('settlement');
  const app = await NestFactory.create(AppModule, { logger });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks(); // finish the current trade before stopping
  const port = process.env.PORT ?? 3002;
  await app.listen(port);
  logger.log(`listening on ${port}`, 'Bootstrap');
}
bootstrap();
