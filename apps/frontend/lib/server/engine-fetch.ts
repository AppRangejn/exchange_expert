const ENGINE_URL = process.env.MATCHING_ENGINE_URL ?? 'http://localhost:3001';

// keeps the real status of the engine, so the browser gets 401, 404, 409...
export class EngineError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter: string | null = null, // seconds, comes with 429
  ) {
    super(message);
  }
}

// longer than the 5 s which one engine waits for another
const TIMEOUT_MS = 10_000;

// errors which mean the request never reached the engine
const NOT_CONNECTED = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
];

// "unavailable" invites to try again. After a lost answer the order may be
// saved already, so then the user has to look first
function noAnswer(err: unknown, method = 'GET'): EngineError {
  const code = (err as { cause?: { code?: string } }).cause?.code;
  if (method === 'GET' || (code && NOT_CONNECTED.includes(code))) {
    return new EngineError(502, 'Біржа зараз недоступна');
  }
  return new EngineError(504, 'Біржа не відповіла. Перед повтором перевірте свої заявки');
}

export async function engineFetch(path: string, init?: RequestInit) {
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${ENGINE_URL}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // inside "try": the connection can break in the middle of the answer
    text = await res.text();
  } catch (err) {
    throw noAnswer(err, init?.method);
  }
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // empty (logout, cancel) or not JSON
  }
  if (!res.ok) {
    // the engine sends a text or a list of texts (validation)
    const message = ([] as string[]).concat(body?.message ?? 'Помилка сервера').join(', ');
    throw new EngineError(res.status, message, res.headers.get('retry-after'));
  }
  return body;
}
