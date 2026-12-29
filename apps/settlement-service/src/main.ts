import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { securityHeaders } from './config/security-headers';
import { JsonLogger } from './logging/json-logger';
import { setupSwagger } from './swagger';

async function bootstrap() {
  const logger = new JsonLogger('settlement');
  const app = await NestFactory.create(AppModule, { logger });
  app.use(securityHeaders());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  setupSwagger(app);
  app.enableShutdownHooks(); // finish the current trade before stopping
  const port = process.env.PORT ?? 3002;
  await app.listen(port);
  logger.log(`listening on ${port}`, 'Bootstrap');
}
bootstrap();
