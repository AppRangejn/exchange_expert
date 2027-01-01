import { NextResponse } from 'next/server';

// without this Next.js would build the answer once and serve it forever
export const dynamic = 'force-dynamic';

// not through the gateway: it would answer for only one of them
const ENGINES = [
  process.env.MATCHING_ENGINE_1_URL ?? 'http://localhost:3001',
  process.env.MATCHING_ENGINE_2_URL ?? 'http://localhost:3011',
];
const SETTLEMENT_URL = process.env.SETTLEMENT_URL ?? 'http://localhost:3002';

// The page needs no login, and one answer costs three requests and a look into the
// database and Redis: everybody who asks within a second gets the same one
const KEEP_MS = 1000;
let last: { at: number; status: ReturnType<typeof readStatus> } | undefined;

// null = the service did not answer
async function statusOf(url: string) {
  try {
    const res = await fetch(`${url}/status`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function readStatus() {
  const [settlement, ...engines] = await Promise.all(
    [SETTLEMENT_URL, ...ENGINES].map(statusOf),
  );
  return { engines, settlement };
}

export async function GET() {
  if (!last || Date.now() - last.at >= KEEP_MS) last = { at: Date.now(), status: readStatus() };
  return NextResponse.json(await last.status);
}
