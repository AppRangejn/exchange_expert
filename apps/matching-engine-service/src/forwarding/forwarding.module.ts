import { Module } from '@nestjs/common';
import { ForwardSecretService } from './forward-secret.service';

// prepares the secret which the engines use to trust forwarded requests
@Module({
  providers: [ForwardSecretService],
})
export class ForwardingModule {}
