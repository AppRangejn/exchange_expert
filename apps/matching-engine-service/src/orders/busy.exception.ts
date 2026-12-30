import { ServiceUnavailableException } from '@nestjs/common';

// the request did not start, so nothing was saved: the user can safely try again
export class BusyException extends ServiceUnavailableException {
  constructor() {
    super('Біржа перевантажена, спробуйте ще');
  }
}
