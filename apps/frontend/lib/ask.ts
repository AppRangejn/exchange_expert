const SITE_DOWN = 'Сайт зараз недоступний, спробуйте ще';

// A request to our own /api, which always answers with JSON. While the website is
// down nginx answers with a plain text, and without a connection there is no answer
// at all: the user must not see the English text of the browser then
export async function ask<T>(url: string, init?: RequestInit) {
  const res = await fetch(url, init).catch(() => null);
  const data = res && ((await res.json().catch(() => null)) as (T & { error?: string }) | null);
  if (!res || data === null) throw new Error(SITE_DOWN);
  return { ok: res.ok, status: res.status, data };
}
