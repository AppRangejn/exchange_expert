# Mini Exchange

This is a small exchange. A user places a limit order to buy or sell. The
matching engine finds the other side, and the settlement service moves money and
instruments between the two wallets.

| Part | Folder | What it does |
|---|---|---|
| Matching engine (NestJS, 2 instances) | `apps/matching-engine-service` | login, orders, order book, WebSocket |
| Settlement (NestJS) | `apps/settlement-service` | wallets, ledger, reconciliation |
| Website (Next.js) | `apps/frontend` | pages for the user |
| PostgreSQL and Redis | `docker-compose.yml` | data, locks, queue |

## How to run

```bash
docker compose up --build
```

- Website: http://localhost:3000
- Engines: http://localhost:3001 and http://localhost:3011
- Settlement: http://localhost:3002
- API docs (Swagger): http://localhost:3001/docs and http://localhost:3002/docs

To add demo data (you need Node 18 or newer):

```bash
node scripts/seed-demo.mjs
```

The script creates two users, `alice.demo@example.com` and
`bob.demo@example.com` (password `demo-password-123`), and places orders for
AAPL, TSLA and BTC. To use both users at the same time, open the second one in a
private window.

### Configuration

Every service has a `.env.example` file, and `docker compose` reads the settings
from it. To change a setting, put it into a `.env` file in the same folder: its
values replace the example ones. This needs Docker Compose 2.24 or newer.
`WALLET_SECRET` must be the same for the engine and settlement.

```bash
# apps/matching-engine-service/.env
JWT_ACCESS_SECRET=a-long-random-text
JWT_REFRESH_SECRET=another-long-random-text
```

The engines need one more secret to talk to each other. It has no default value:
if `FORWARD_SECRET` is not set, a random one is made and shared through Redis.

To open the website from another computer, set `NEXT_PUBLIC_WS_URL` before
`docker compose up --build`, for example `ws://192.168.1.10:3001`.

The secrets in these files are only for your own computer.

### Tests

```bash
docker compose up -d exchange-db redis
cd apps/matching-engine-service && npm ci && npm test
cd ../settlement-service && npm ci && npm test
```

Tests use Redis database 15, so they do not touch the queues of a running stack.

GitHub Actions runs lint, type check, tests and build on every push and pull
request.

## Data path

```
order (HTTP)
  -> matching engine   saves the orders and trades in one database transaction
  -> publisher         sends every new trade to the queue
  -> Redis Stream      one stream for each instrument
  -> settlement        moves money and instruments, once for each trade
  -> Redis Pub/Sub     says that two balances changed
  -> WebSocket         the wallet page loads the new balance
```

## Order book consistency

Only one engine works with an instrument at a time. This engine is the owner.

- The owner keeps the order book in memory. It takes the orders of one
  instrument one by one, in the order they came. So two orders can never use the
  same old book.
- The better price goes first. If the price is the same, the older order goes
  first.
- A user's own orders are never matched with each other.
- If a request comes to the other engine, it sends the request to the owner.
- The new order, the changed orders and the trades are saved in one transaction.
  The book in memory changes only after that.

The order book does not depend on the queue. The queue only takes finished
trades to settlement.

The website gets the full book one time, and after that only the price levels
which changed. Every change has a number. If the website sees that it missed a
change, or if it reconnects, it asks for the full book again. At this time it
shows the status `stale` or `reconnecting`.

## Failover

- The owner holds a key `owner:<instrument>` in Redis. The key lives 10 seconds,
  and the owner renews it every 3.3 seconds.
- If the owner dies, nobody renews the key and it disappears. The next request
  for this instrument on the other engine takes the key, loads the open orders
  from the database and continues.
- If somebody watches the book of this instrument, their engine also asks for it
  every 5 seconds, so it takes over a free instrument without a new order.
- **An instrument is not available for up to about 10 seconds** (about 8 seconds
  in the chaos test). In this time new orders get error 503.
- When an engine is stopped in a normal way, it gives its keys back at once.
- This works for the API. The website uses only the first engine and does not
  switch to the second one.

**Split brain.** An old owner may not know that it lost the key. To protect from
this, every new owner gets a bigger number (epoch) in the database. Every write
checks this number in the same transaction, so the old owner cannot write
anything.

**Lost or double orders.** An accepted order is already in the database, so it
is not lost. An order with error 503 is not saved. If the engine sends a request
to the owner and gets no answer, the user gets error 504. The order may be saved
or not, so the user should check "My orders" before sending it again. The
website does the same: after 10 seconds or a broken connection it asks the user
to check "My orders".

## Exactly-once settlement

The queue can deliver a trade more than one time, but the money moves only once.

1. The publisher marks a trade as sent only after Redis accepted it. After a
   crash it can send the trade again, but it cannot lose it.
2. Settlement confirms a message (`XACK`) only after the money has moved.
3. The trade ID is the primary key of the `settled_trades` table. It is saved in
   the same transaction as the money. If the same trade comes again, nothing
   happens.
4. The ledger is double-entry: every movement has an opposite one.

A message which cannot be read goes to the `trades-dead` stream.

To check that trades and money agree, open
`http://localhost:3002/trades/reconciliation`. To check one period, add
`?from=2026-01-01&to=2026-02-01`. Only one check can run at a time, another one
gets error 503.

It also counts `missingTrades`: trades which the engine made more than a minute
ago, but which were never settled.

And `unmatchedTrades`: trades which were settled, but the engine has no such
trade, or has it with another price, quantity, buyer or seller.

Database indexes: orders by owner, and by instrument and status; trades by
buyer, seller, time and publish state; settled trades by time; ledger entries by
user and by trade.

## Why Redis

Redis does three jobs here: owner locks, the trade queue and live messages. So
there is one service less to run. Kafka or RabbitMQ would add one more service,
and this project does not need their size. Redis writes every change to disk
(`appendfsync always`), so the trades in the queue are not lost after a restart.

**Order of events.** A Redis Stream keeps messages in the order they were added.
There is one stream for each instrument, only one publisher works at a time, and
settlement stops at the first message which failed. The publisher sends trades
by their time. Trades made in the same millisecond (for example, by one big
order) have no fixed order. This does not change any balance, because settlement
only adds and subtracts.

## Security and monitoring

- JWT tokens: the access token lives 15 minutes, the refresh token 7 days.
- A user can cancel only their own orders and see only their own wallet.
- All input is checked: price from 0.01 to 1,000,000,000, quantity up to
  10,000,000.
- One user can send at most 10 new orders and 10 cancels per second, and can
  have at most 100 waiting orders.
- Logs are in JSON. One trace ID goes from the order to the money movement.
- The engines and settlement have `/metrics`. The website has a status page at
  `/status`.

## Problems found

Problems 1-14 and 21 were in the starter code. Problems 15-20 and 22-26 were in
my own changes.

The five kinds of problems from the task are: concurrency (3, 4), the lock (10),
another user's order (2), a website which is behind and does not know it (9),
and a test which always passed (1).

| # | Problem | How it was fixed | Proof |
|---|---|---|---|
| 1 | The self-trade test always passed (`toBeTruthy`) | It now checks that there are no trades and both orders stay | `self-trade.spec.ts` |
| 2 | Anyone could cancel another user's order | The order is searched by ID and owner; other orders give 404 | `cancel-order.spec.ts` |
| 3 | Two orders at the same time used the same old book, so one order was filled twice | One queue for each instrument | `concurrency.spec.ts` |
| 4 | A later buy order could go before a cancel and trade with the cancelled order | Orders and cancels take a place in the queue when they come | `concurrency.spec.ts` |
| 5 | Cancel took the instrument from the URL, so a wrong value left the order in the book | The instrument is read from the saved order | the parameter was removed |
| 6 | A waiting order was not updated in the database after a trade | All changed orders are saved together | `fill-persistence.spec.ts` |
| 7 | Cancel set the remaining quantity to 0, so the order looked fully filled | The remaining quantity is kept | `fill-persistence.spec.ts` |
| 8 | After a restart the book was empty, but open orders stayed in the database | The new owner loads open orders from the database | `restore-book.spec.ts`, chaos test |
| 9 | The website did not get book updates and could not notice it; the book showed other users' IDs | Every change has a number; only price and quantity are public | `live-book.spec.ts` |
| 10 | The Redis lock had no TTL, release was not atomic, and the lock was not used | TTL, renewal, Lua scripts, epoch in the database | `redis-lock.spec.ts`, `ownership.spec.ts` |
| 11 | `POST /trades/settle` had no authorization, so anyone could move money once settlement worked | Removed; trades come only from the queue | the route was removed |
| 12 | No limits for price and quantity; big numbers lost precision | Limits, error 400 | `order-limits.spec.ts` |
| 13 | The website did not send the token, and every error became 400 | Login page, real status codes | checked in the browser |
| 14 | `docker compose up` could not build the website | Fixed the code, added `.dockerignore` | CI job `docker` |
| 15 | If the last book change was lost, the website stayed old | The engine tries to publish again, and every 5 seconds sends the last number; a page which is behind asks for the full book | `feed-recovery.spec.ts` |
| 16 | A new owner could start with a smaller book number than the old one reached, so live updates were refused | The number starts at epoch × 1,000,000,000 | `restore-book.spec.ts` |
| 17 | Reconciliation said `ok` even when a trade was never settled | It also compares with the trades of the engine | `settlement.spec.ts` |
| 18 | Tests read the queues of a running stack and could confirm a real trade without moving money | Tests use their own Redis database | `test/setup/redis-db.ts` |
| 19 | An order which filled about 7,000 small orders failed, and the small orders stayed in the book | Trades are inserted in parts inside one transaction | `trade-persistence.spec.ts` |
| 20 | The website said "unavailable" after a lost answer, so the user could send the same order twice | 504 "check your orders" and a 10 s timeout | checked by hand |
| 21 | Changing the websocket address had no effect in Docker | It is passed to the build of the image | checked by hand |
| 22 | A wrong value like `ORDER_RATE_LIMIT=10/s` turned the limit off without any sign | The engine does not start and says which setting is wrong | `env.spec.ts` |
| 23 | The engine could die after saving an order but before publishing the book; watchers saw the old book as `live` until somebody used the instrument | Every 5 s the engine asks for the depth of watched instruments, so a free one is loaded from the database and published | `feed-recovery.spec.ts`, checked by hand with a forced crash |
| 24 | The secret between the engines was public in `.env.example`, so any user could send it in a header and skip the rate limit | No default value: a random secret is made and shared through Redis | `forward-secret.spec.ts` |
| 25 | `docker compose` read only `.env.example`, so a user's own `.env` had no effect | `.env` is read after the example | checked by hand |
| 26 | Reconciliation said `ok` when money moved for a trade which the engine never made, or with another price | Every settled trade must also be in the table of the engine, with the same numbers and people | `settlement.spec.ts` |

### How to reproduce

For the other problems, the test in the Proof column repeats the situation. The
problems below have no such test. "Starter code" is the first commit.

- **1** (the test which always passed): remove `!sameOwner` in `matcher.ts`. The
  old test still passes, the new one fails.
- **5** (starter code): place a sell order for `ABC`, then call
  `DELETE /orders/<id>?instrument=XYZ`. The order becomes `cancelled`, but
  `GET /orders/book?instrument=ABC` still shows it.
- **11** (starter code): call `POST http://localhost:3002/trades/settle` with no
  token. The answer is about the body (400), not 401: anyone can call it.
- **13** (starter code, after the fix of 14): send an order from the `/orders`
  page. `/api/orders` answers 400, with the 401 of the engine inside.
- **14** (starter code): run `docker compose build frontend`. It stops on the
  lint error `react/no-unescaped-entities`.
- **18**: remove `setupFiles` for Jest in `package.json` of settlement and run
  the tests while the stack is running. Both read the same queues.
- **20**: run `docker compose pause matching-engine-service` and send an order
  from the website. After 10 seconds it asks to check "My orders". Before the
  fix there was no time limit, and a broken connection said "unavailable".
- **21** (starter code, after the fix of 14): build the website with another
  `NEXT_PUBLIC_WS_URL`. The browser code still has `ws://localhost:3001`.
- **25**: put `JWT_ACCESS_SECRET=my-secret` into
  `apps/matching-engine-service/.env`, start the stack and run
  `docker compose exec matching-engine-service printenv JWT_ACCESS_SECRET`.
  Before the fix it printed `change-me-access`.

## Chaos test

The test needs higher limits, or it stops at 10 orders per second and 100
waiting orders.

```bash
docker compose -f docker-compose.yml -f docker-compose.chaos.yml up --build -d
node scripts/chaos-test.mjs
```

8 clients send orders to both engines. At second 5 the test kills the owner of
the instrument (`docker compose kill`), and at second 25 starts it again.

After that the test checks that:

- no accepted order is lost or saved twice;
- the filled quantity is equal to the sum of the trades;
- every trade is settled exactly once, and the wallets are correct;
- the order book is equal to the open orders in the database.

**Before the fixes** (first commit, checked by hand): there was no failover.
After a restart the book was empty, but open orders were still in the database,
so a new order could not find its match.

**After the fixes:** the test passes. One run sends about 2,500 orders and about
1,500 of them are accepted; the others get error 503 or no answer while an engine
is down. The new owner accepts orders after about 8 seconds. If the new owner
does not load the book from the database, this test fails.

**Also checked by hand:** the engine and settlement were killed while 2,000
trades were in the queue, and all trades were settled one time. Redis and
PostgreSQL were stopped and started again.

**Not tested:** failure of Redis or PostgreSQL under load.

## Not done, or what I would do differently

- There is no load balancer. The website talks only to the first engine. If it
  dies, the second engine takes the instruments, but only its API (port 3011)
  can be used.
- There is no money check before an order, so a balance can be negative.
- A logged-in user can create a new instrument with an order, and an engine
  keeps each of them. A list of allowed instruments would fix this.
- There is no idempotency key for orders, so sending again after error 504 can
  make a second order.
- TypeORM `synchronize` creates the database tables. A real project needs
  migrations.
- Prices and quantities are JavaScript numbers with limits. Integers or a
  decimal library would be safer.
- Only one settlement instance is supported, and old queue messages are never
  deleted.
- It is not safe enough for real use: `/status`, `/metrics` and reconciliation
  need no login, any website can call the API (CORS), login attempts are not
  limited, and up to 20 orders can pass at the border of two seconds. The
  secrets in `.env.example` are public, so a real server needs its own.
- Settlement trusts the queue, and Redis has no password. Redis and PostgreSQL
  are open only to the same computer.
- There is no automatic test for the reconnect logic of the website.
