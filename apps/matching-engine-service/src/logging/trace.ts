import { Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { count } from '../monitoring/metrics';
import { isFromOtherEngine } from '../orders/owner-forwarder';

export const TRACE_HEADER = 'x-trace-id';
// a client value goes into our logs, so only short simple ids are accepted
const VALID_ID = /^[A-Za-z0-9-]{8,64}$/;

// remembers the id for everything done while one request is handled,
// so it does not have to be passed through every function
const storage = new AsyncLocalStorage<string>();

export const currentTraceId = () => storage.getStore();
export const runWithTrace = <T>(traceId: string, work: () => T): T => storage.run(traceId, work);

const logger = new Logger('HTTP');

// gives every request an id and logs how it ended (no bodies, no tokens)
export function traceRequests(req: Request, res: Response, next: NextFunction): void {
  const received = req.header(TRACE_HEADER);
  const traceId = received && VALID_ID.test(received) ? received : randomUUID();
  const started = Date.now();
  res.setHeader(TRACE_HEADER, traceId);
  res.on('finish', () => {
    // counted once, by the instance which got the order from the user
    const isOrder = req.method === 'POST' && req.path === '/orders';
    if (isOrder && res.statusCode >= 400 && !isFromOtherEngine(req.headers)) {
      count('orders_rejected_total');
    }
    logger.log({
      message: 'request finished',
      traceId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Date.now() - started,
    });
  });
  runWithTrace(traceId, next);
}
