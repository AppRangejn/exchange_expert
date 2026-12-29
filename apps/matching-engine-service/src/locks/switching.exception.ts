import { ServiceUnavailableException } from '@nestjs/common';

// the instrument is moving to another engine right now: nothing was saved,
// the user can safely try again
export class SwitchingException extends ServiceUnavailableException {
  constructor() {
    super('Біржа перемикається на інший сервер, спробуйте ще');
  }
}
