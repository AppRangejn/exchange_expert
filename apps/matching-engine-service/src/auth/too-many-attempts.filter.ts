import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { TooManyAttemptsException } from './auth-limit.service';

// the usual answer of Nest, plus the header which says when to come back
@Catch(TooManyAttemptsException)
export class TooManyAttemptsFilter implements ExceptionFilter {
  catch(err: TooManyAttemptsException, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(err.getStatus())
      .set('Retry-After', String(err.seconds))
      .json({ statusCode: err.getStatus(), message: err.message });
  }
}
