// Chaos test: kill the engine which owns an instrument while orders are coming
// in, then check that nothing was lost, duplicated or paid twice.
//
//   docker compose -f docker-compose.yml -f docker-compose.chaos.yml up --build -d
//   node scripts/chaos-test.mjs
//
// Uses a new instrument and new users on every run, so it can be repeated.
import { execFileSync } from 'node:child_process';

const ENGINES = {
  'matching-engine-service': process.env.ENGINE_1_URL ?? 'http://localhost:3010',
  'matching-engine-2': process.env.ENGINE_2_URL ?? 'http://localhost:3011',
};
const SETTLEMENT_URL = process.env.SETTLEMENT_URL ?? 'http://localhost:3002';

const KILL_AT_MS = 5_000;
const RESTART_AT_MS = 25_000;
const STOP_AT_MS = 35_000;
const CLIENTS = 8;

const run = Date.now().toString().slice(-8);
const INSTRUMENT = `CH${run}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const compose = (...args) =>
  execFileSync('docker', ['compose', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const redis = (command) =>
  compose('exec', '-T', 'redis', 'sh', '-c',
    `REDISCLI_AUTH="$(cat /keys/redis/redis-password)" redis-cli --raw ${command}`);
const sql = (query) =>
  compose('exec', '-T', 'exchange-db', 'psql', '-U', 'exchange', '-d', 'exchange', '-tA', '-c', query)
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('|'));
// money and quantities are compared as integers, never as floats
const units = (text, decimals = 8) => {
  const [whole, fraction = ''] = text.split('.');
  const sign = whole.startsWith('-') ? -1n : 1n;
  return (
    BigInt(whole) * 10n ** BigInt(decimals) +
    sign * BigInt(fraction.padEnd(decimals, '0').slice(0, decimals))
  );
};

async function request(url, { token, body } = {}) {
  try {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  } catch {
    return { status: 0, data: null }; // no answer at all
  }
}

async function register(name) {
  const { status, data } = await request(`${ENGINES['matching-engine-service']}/auth/register`, {
    body: { email: `chaos-${name}-${run}@test.local`, password: 'password123' },
  });
  if (status !== 201) throw new Error(`Cannot register, is the stack running? (status ${status})`);
  return data.accessToken;
}

const failures = [];
function check(name, problems) {
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${name}`);
  for (const problem of problems.slice(0, 5)) console.log(`       ${problem}`);
  if (problems.length) failures.push(name);
}

// 1. load: buyers and sellers are different people, so the book must never cross
const users = {
  buy: [await register('buyer1'), await register('buyer2')],
  sell: [await register('seller1'), await register('seller2')],
};
// Nobody can sell what they do not have, and the instrument is new. The first look
// at the wallet gives the starting funds, the rest comes from the bank, with both
// sides in the ledger
const SELLER_HAS = 100_000;
const idOf = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub;
for (const token of [...users.buy, ...users.sell]) {
  const { status } = await request(`${ENGINES['matching-engine-service']}/wallet`, { token });
  if (status !== 200) throw new Error(`Cannot open a wallet (status ${status})`);
}
const sellers = users.sell.map(idOf);
sql(`
  with gift as (select gen_random_uuid() as id),
  entries as (
    insert into ledger_entries ("tradeId", "userId", asset, amount)
    select gift.id, u.name, '${INSTRUMENT}', u.amount from gift, (values
      ${sellers.map((id) => `('${id}', ${SELLER_HAS})`).join(', ')},
      ('$BANK', ${-SELLER_HAS * sellers.length})) as u(name, amount)
    returning "userId", asset, amount)
  insert into wallets ("userId", asset, balance) select "userId", asset, amount from entries`);

const sent = []; // { quantity, status, sentAt, at }
let counter = 0;
const started = Date.now();
const elapsed = () => Date.now() - started;

async function client() {
  while (elapsed() < STOP_AT_MS) {
    const n = ++counter;
    const side = n % 2 ? 'sell' : 'buy';
    // every order gets its own quantity: this is how we find it in the db later
    const quantity = Number((1 + n / 1e8).toFixed(8));
    const urls = Object.values(ENGINES);
    const sentAt = elapsed();
    const { status } = await request(`${urls[Math.floor(Math.random() * urls.length)]}/orders`, {
      token: users[side][n % 4 < 2 ? 0 : 1],
      body: { instrument: INSTRUMENT, side, price: 99 + Math.floor(Math.random() * 3), quantity },
    });
    sent.push({ quantity: quantity.toFixed(8), status, sentAt, at: elapsed() });
    await sleep(100);
  }
}

// 2. chaos: kill whoever owns the instrument, bring it back later
let victim;
let killedAt;
async function chaos() {
  await sleep(KILL_AT_MS);
  const owner = redis(`get owner:${INSTRUMENT}`);
  // anything else, for example an error of Redis, would make us kill the wrong one
  if (!owner.startsWith('http://')) throw new Error(`Cannot find the owner: ${owner}`);
  victim = owner.startsWith('http://matching-engine-2') ? 'matching-engine-2' : 'matching-engine-service';
  compose('kill', victim);
  killedAt = elapsed();
  console.log(`killed the owner: ${victim}`);
  await sleep(RESTART_AT_MS - elapsed());
  compose('start', victim);
  console.log(`started ${victim} again`);
}

console.log(`instrument ${INSTRUMENT}, sending orders for ${STOP_AT_MS / 1000} s`);
await Promise.all([chaos(), ...Array.from({ length: CLIENTS }, client)]);

// 3. wait until every trade reaches settlement
const count = (table) => Number(sql(`select count(*) from ${table} where instrument = '${INSTRUMENT}'`)[0][0]);
for (let i = 0; i < 60 && (count('settled_trades') < count('trades') || count('trades') === 0); i++) {
  await sleep(500);
}

// 4. checks
const orders = sql(
  `select id, side, price, quantity, "remainingQuantity" from orders where instrument = '${INSTRUMENT}'`,
).map(([id, side, price, quantity, remaining]) => ({ id, side, price, quantity, remaining }));
const trades = sql(
  `select id, "buyOrderId", "sellOrderId", "buyerId", "sellerId", quantity from trades where instrument = '${INSTRUMENT}'`,
).map(([id, buyOrderId, sellOrderId, buyerId, sellerId, quantity]) => ({
  id, buyOrderId, sellOrderId, buyerId, sellerId, quantity,
}));

const accepted = sent.filter((o) => o.status === 201);
const survivedBy = accepted.filter((o) => o.sentAt > killedAt).sort((a, b) => a.at - b.at);
const statuses = sent.reduce((all, o) => ({ ...all, [o.status]: (all[o.status] ?? 0) + 1 }), {});
console.log(`sent ${sent.length} orders, answers: ${JSON.stringify(statuses)} (0 = no answer)`);
console.log(`orders in db ${orders.length}, trades ${trades.length}`);
if (survivedBy.length) {
  console.log(`first order accepted after the kill: ${((survivedBy[0].at - killedAt) / 1000).toFixed(1)} s later`);
}

check('the rate limit did not get in the way',
  statuses[429] ? [`${statuses[429]} orders got 429, start the stack with docker-compose.chaos.yml`] : []);

check('orders were accepted both before and after the kill',
  accepted.some((o) => o.at < killedAt) && survivedBy.length ? [] : ['the kill did not happen under load']);

const inDb = new Map();
for (const o of orders) inDb.set(o.quantity, (inDb.get(o.quantity) ?? 0) + 1);
check('no accepted order is lost',
  accepted.filter((o) => !inDb.has(o.quantity)).map((o) => `order with quantity ${o.quantity} is missing`));
check('no order is stored twice',
  [...inDb].filter(([, n]) => n > 1).map(([q, n]) => `quantity ${q} stored ${n} times`));
// 503 means "not done, try again"; 504 and 0 are "unknown", both outcomes are fine
check('refused orders are not stored',
  sent.filter((o) => o.status >= 400 && o.status < 504 && inDb.has(o.quantity))
    .map((o) => `quantity ${o.quantity} got ${o.status} but is stored`));

const filled = new Map();
for (const t of trades) {
  for (const id of [t.buyOrderId, t.sellOrderId]) filled.set(id, (filled.get(id) ?? 0n) + units(t.quantity));
}
check('what an order lost equals the sum of its trades (nothing filled twice)',
  orders.filter((o) => units(o.quantity) - units(o.remaining) !== (filled.get(o.id) ?? 0n))
    .map((o) => `order ${o.id}: ${o.quantity} - ${o.remaining} differs from its trades`));

const settled = count('settled_trades');
check('every trade is settled exactly once',
  settled === trades.length ? [] : [`${trades.length} trades, ${settled} settled`]);

// numbers go 1, 2, 3... in the queue; a repeat after a crash is allowed
const queue = redis(`xrange trades:${INSTRUMENT} - +`);
const numbers = [...new Set([...queue.matchAll(/"seq":(\d+)/g)].map(([, seq]) => Number(seq)))];
check('trades are in the queue in the order they were made, with no gaps',
  numbers.length === trades.length && numbers.every((seq, i) => seq === i + 1) ? [] : [`${numbers.length} numbers for ${trades.length} trades`]);

const expected = new Map(sellers.map((id) => [id, units(String(SELLER_HAS), 10)]));
for (const t of trades) {
  expected.set(t.buyerId, (expected.get(t.buyerId) ?? 0n) + units(t.quantity, 10));
  expected.set(t.sellerId, (expected.get(t.sellerId) ?? 0n) - units(t.quantity, 10));
}
const wallets = new Map(
  sql(`select "userId", balance from wallets where asset = '${INSTRUMENT}'`).map(([u, b]) => [u, units(b, 10)]),
);
check('wallets match the trades',
  [...expected].filter(([user, value]) => wallets.get(user) !== value).map(([user]) => `wallet of ${user}`));

const { data: reconciliation } = await request(`${SETTLEMENT_URL}/trades/reconciliation`);
check('reconciliation: money adds up',
  reconciliation?.ok ? [] : [JSON.stringify(reconciliation)]);

// the live book must be exactly the unfinished orders of the db
const { data: book } = await request(`${ENGINES['matching-engine-service']}/orders/book?instrument=${INSTRUMENT}`, {
  token: users.buy[0],
});
const bookProblems = [];
for (const [side, key] of [['buy', 'bids'], ['sell', 'asks']]) {
  const fromDb = new Map();
  for (const o of orders.filter((x) => x.side === side && units(x.remaining) > 0n)) {
    fromDb.set(o.price, (fromDb.get(o.price) ?? 0n) + units(o.remaining));
  }
  const levels = book?.[key] ?? [];
  if (levels.length !== fromDb.size || levels.some((l) => fromDb.get(l.price) !== units(l.quantity))) {
    bookProblems.push(`${key}: book ${JSON.stringify(levels)} differs from db`);
  }
}
check('the book equals the open orders in the db', bookProblems);
const bestBid = Number(book?.bids[0]?.price ?? 0);
const bestAsk = Number(book?.asks[0]?.price ?? Infinity);
check('the book is not crossed (no missed match)',
  bestBid < bestAsk ? [] : [`best bid ${bestBid} >= best ask ${bestAsk}`]);

console.log(failures.length ? `\nFAILED: ${failures.length} check(s)` : '\nPASSED');
process.exit(failures.length ? 1 : 0);
