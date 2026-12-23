import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

const DESCRIPTION = `Register or log in, copy accessToken, press "Authorize" and paste it. The token lives 15 minutes.

Live updates go through socket.io on the same address and are not part of this page.
Send "subscribe" with an instrument name, then listen for "snapshot", "book", "trades" and "trade".
For your wallet send "watch-wallet" with a ticket, then listen for "wallet-changed".`;

export function buildDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Matching engine')
    .setDescription(DESCRIPTION)
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}

// page at /docs, the same description as JSON at /docs-json
export function setupSwagger(app: INestApplication): void {
  SwaggerModule.setup('docs', app, buildDocument(app));
}
