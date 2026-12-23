// Fills a local exchange with demo data: two users, three tickers, some trades
// and some orders still waiting in the book. All prices are made up.
//
//   docker compose up --build -d
//   node scripts/seed-demo.mjs
//
// Running it again reuses the users and adds the same orders once more.

const API_URL = process.env.API_URL ?? 'http://localhost:3001';
// for local demo only
const PASSWORD = 'demo-password-123';
const ALICE = 'alice.demo@example.com';
const BOB = 'bob.demo@example.com';

// the order matters: a trade happens when a new order meets a waiting one.
// Nobody crosses their own orders
const ORDERS = [
  [BOB, 'AAPL', 'sell', 230.5, 10],
  [ALICE, 'AAPL', 'buy', 230.5, 4], // trade: 4 of 10
  [BOB, 'AAPL', 'sell', 231.2, 6],
  [ALICE, 'AAPL', 'buy', 229, 5],
  [ALICE, 'AAPL', 'buy', 228.5, 8],

  [BOB, 'TSLA', 'sell', 352, 5],
  [ALICE, 'TSLA', 'buy', 352, 2], // trade
  [ALICE, 'TSLA', 'sell', 353.5, 3],
  [BOB, 'TSLA', 'buy', 350, 4],
  [BOB, 'TSLA', 'buy', 349, 7],

  [ALICE, 'BTC', 'sell', 65200, 0.5],
  [BOB, 'BTC', 'buy', 65200, 0.2], // trade
  [BOB, 'BTC', 'buy', 64900, 0.15],
  [ALICE, 'BTC', 'sell', 65500, 0.3],
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function post(path, body, token) {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const fail = (what, { status, data }) => {
  throw new Error(`${what}: ${status} ${JSON.stringify(data)}`);
};

// registers the user, or logs in if a previous run has already done it
async function signIn(email) {
  const credentials = { email, password: PASSWORD };
  let res = await post('/auth/register', credentials);
  if (res.status === 409) res = await post('/auth/login', credentials);
  if (res.status >= 300) fail(`sign in ${email}`, res);
  return res.data.accessToken;
}

async function main() {
  const tokens = { [ALICE]: await signIn(ALICE), [BOB]: await signIn(BOB) };
  for (const [user, instrument, side, price, quantity] of ORDERS) {
    const res = await post('/orders', { instrument, side, price, quantity }, tokens[user]);
    if (res.status >= 300) fail(`order ${side} ${instrument}`, res);
    // stay well under the limit of orders per second
    await sleep(150);
  }
  console.log(`Done: ${ORDERS.length} orders. Log in on http://localhost:3000 as`);
  console.log(`  ${ALICE} or ${BOB}, password: ${PASSWORD}`);
}

main().catch((err) => {
  console.error(err.cause?.code === 'ECONNREFUSED' ? `No engine at ${API_URL}` : err.message);
  process.exit(1);
});
