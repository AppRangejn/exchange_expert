import { ServiceUnavailableException } from '@nestjs/common';

export class NotOwnerException extends ServiceUnavailableException {
  constructor(readonly ownerUrl: string) {
    super('Інструмент обробляє інший сервер, спробуйте ще');
  }
}
