import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

// page at /docs, the same description as JSON at /docs-json
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Settlement')
    .setDescription('Read only: trades arrive through the Redis queue, never over HTTP.')
    .setVersion('0.1.0')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
}
