import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { DatabaseDownFilter } from './database/database-down.filter';
import { JsonLogger } from './logging/json-logger';
import { setupSwagger } from './swagger';
import { traceRequests } from './logging/trace';

async function bootstrap() {
  const logger = new JsonLogger('matching-engine');
  const app = await NestFactory.create(AppModule, { logger });
  app.use(traceRequests);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new DatabaseDownFilter(app.get(HttpAdapterHost).httpAdapter));
  app.enableCors();
  setupSwagger(app);
  app.enableShutdownHooks(); // release instrument keys on stop
  const port = process.env.PORT ?? 3001;
  await app.listen(port);
  logger.log(`listening on ${port}`, 'Bootstrap');
}
bootstrap();
