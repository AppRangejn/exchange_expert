import { AsyncLocalStorage } from 'async_hooks';

export const TRACE_HEADER = 'x-trace-id';

// remembers the id for everything done while one request is handled,
// so it does not have to be passed through every function
const storage = new AsyncLocalStorage<string>();

export const currentTraceId = () => storage.getStore();
export const runWithTrace = <T>(traceId: string, work: () => T): T => storage.run(traceId, work);
