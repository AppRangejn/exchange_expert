const ENGINE_URL = process.env.MATCHING_ENGINE_URL ?? 'http://localhost:3001';

// keeps the real status of the engine, so the browser gets 401, 404, 409...
export class EngineError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function engineFetch(path: string, init?: RequestInit) {
  let res: Response;
  try {
    res = await fetch(`${ENGINE_URL}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      cache: 'no-store',
    });
  } catch {
    throw new EngineError(502, 'Біржа зараз недоступна');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // the engine sends a text or a list of texts (validation)
    const message = ([] as string[]).concat(body?.message ?? 'Помилка сервера').join(', ');
    throw new EngineError(res.status, message);
  }
  return body;
}
