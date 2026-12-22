import { ServiceUnavailableException } from '@nestjs/common';

export class NotOwnerException extends ServiceUnavailableException {
  constructor(readonly ownerUrl: string) {
    super('This instrument is handled by another instance, try again');
  }
}
