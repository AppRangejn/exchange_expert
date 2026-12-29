import { GatewayTimeoutException, HttpException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { NotOwnerException } from '../locks/not-owner.exception';
import { TRACE_HEADER, currentTraceId } from '../logging/trace-context';

const FORWARDED_HEADER = 'x-engine-forwarded';

// true only if the header carries the secret which the engines share,
// a user cannot make it up
export function isFromOtherEngine(headers: IncomingRequest['headers']): boolean {
  const secret = Buffer.from(process.env.FORWARD_SECRET ?? '');
  const received = Buffer.from(String(headers[FORWARDED_HEADER] ?? ''));
  return secret.length > 0 && received.length === secret.length && timingSafeEqual(received, secret);
}

// errors which mean the request never left this server
const NOT_CONNECTED = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
];

export interface IncomingRequest {
  method: string;
  originalUrl: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

// Runs the handler here; if another instance owns the instrument, repeats the
// same request there (the owner checks the user's token again).
export async function runOnOwner<T>(req: IncomingRequest, local: () => Promise<T>): Promise<T> {
  try {
    return await local();
  } catch (err) {
    // never forward twice, two instances could bounce a request forever
    if (!(err instanceof NotOwnerException) || req.headers[FORWARDED_HEADER]) throw err;
    return forward<T>(err, req);
  }
}

async function forward<T>(notOwner: NotOwnerException, req: IncomingRequest): Promise<T> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${notOwner.ownerUrl}${req.originalUrl}`, {
      method: req.method,
      headers: {
        'content-type': 'application/json',
        authorization: String(req.headers.authorization ?? ''),
        [TRACE_HEADER]: currentTraceId() ?? '', // the same id on both instances
        [FORWARDED_HEADER]: process.env.FORWARD_SECRET || '1',
      },
      body: req.method === 'POST' ? JSON.stringify(req.body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    text = await res.text();
  } catch (err) {
    const code = (err as { cause?: { code?: string } }).cause?.code;
    if (code && NOT_CONNECTED.includes(code)) throw notOwner; // safe to retry
    // timeout or broken connection: the owner may have done the work
    throw new GatewayTimeoutException('Сервер не відповів, перевірте свої заявки');
  }
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new HttpException(data, res.status);
  return data as T;
}
