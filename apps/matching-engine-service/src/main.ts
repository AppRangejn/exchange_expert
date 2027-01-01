import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { DatabaseDownFilter } from './database/database-down.filter';
import { JsonLogger } from './logging/json-logger';
import { setupSwagger } from './swagger';
import { noStore, securityHeaders } from './config/security-headers';
import { TRUSTED_PROXIES } from './config/trusted-proxies';
import { traceRequests } from './logging/trace';

async function bootstrap() {
  const logger = new JsonLogger('matching-engine');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger });
  app.set('trust proxy', TRUSTED_PROXIES);
  app.use(securityHeaders());
  app.use(noStore);
  app.use(traceRequests);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new DatabaseDownFilter(app.get(HttpAdapterHost).httpAdapter));
  setupSwagger(app);
  app.enableShutdownHooks(); // release instrument keys on stop
  const port = process.env.PORT ?? 3001;
  await app.listen(port);
  logger.log(`listening on ${port}`, 'Bootstrap');
}
bootstrap();
