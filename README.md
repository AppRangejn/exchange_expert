# Mini Exchange

A small exchange. Users place limit orders to buy and sell, the matching engine
connects buyers with sellers, and the settlement service moves money and
instruments between their wallets.

| Part | Folder | What it does |
|---|---|---|
| Matching engine (NestJS, 2 instances) | `apps/matching-engine-service` | login, orders, order book, WebSocket |
| Settlement (NestJS) | `apps/settlement-service` | wallets, ledger, reconciliation |
| Frontend (Next.js) | `apps/frontend` | pages for the user |
| PostgreSQL, Redis | `docker-compose.yml` | data, locks, queue |

## How to run

```bash
docker compose up --build
```

- Website: http://localhost:3000
- Engines: http://localhost:3001 and http://localhost:3011
- Settlement: http://localhost:3002
- API docs (Swagger): http://localhost:3001/docs and http://localhost:3002/docs

Demo data (needs Node 18+):

```bash
node scripts/seed-demo.mjs
```

It creates `alice.demo@example.com` and `bob.demo@example.com`
(password `demo-password-123`) and places orders for AAPL, TSLA and BTC.
To use two users at the same time, open the second one in a private window.

The secrets in `.env.example` are only for running on your own computer.

### Tests

```bash
docker compose up -d exchange-db redis
cd apps/matching-engine-service && npm ci && npm test
cd ../settlement-service && npm install && npm test
```

CI (GitHub Actions) runs lint, type check, tests and build on every push and
pull request.

## Data path

```
order (HTTP)
  -> matching engine   saves orders and trades in one database transaction
  -> publisher         sends each new trade to the queue
  -> Redis Stream      one stream per instrument
  -> settlement        moves money and instruments, once per trade
  -> Redis Pub/Sub     "these two balances changed"
  -> WebSocket         the wallet page loads the new balance
```

## Order book consistency

**Only one engine works with an instrument at a time (single writer).**

- The owner keeps the book in memory and handles the orders of one instrument
  one by one, in the order it receives them. So two orders can never use the
  same old book.
- Better price goes first. With the same price, the older order goes first.
- A user's own orders are never matched with each other.
- An engine that is not the owner forwards the request to the owner.
- The new order, the changed orders and the trades are saved in one
  transaction. The book in memory changes only after that.

The order book does not depend on the queue. The queue only carries finished
trades to settlement.

The website gets the whole book once, then only the price levels which
changed. Every change names the sequence number it was counted from. If that is
not the number on the screen, or the website reconnects, it asks for the whole
book again and shows the status `stale` or `reconnecting`.

## Failover

- The owner holds a Redis key `owner:<instrument>` with a TTL of 10 seconds and
  renews it every 3.3 seconds.
- If the owner dies, the key expires. The next request for this instrument on
  another engine takes the key, loads the open orders from the database and
  continues.
- **Downtime: up to about 10 seconds** (about 8 seconds in the chaos test).
  In this time new orders get error 503. On a normal shutdown the engine
  releases its keys at once.
- This is true for the API. The website uses only the first engine and does not
  switch to the second one.

**Split brain** (an old owner does not know that it lost the key): every new
owner gets a bigger number (epoch) in the database. Each write checks this
number in the same transaction, so the old owner cannot write anything.

**Lost or repeated orders:** an accepted order is already in the database, so it
is not lost. An order refused with 503 is not saved. If the owner does not
answer a forwarded request, the client gets 504: the order may or may not be
saved, so the user should check "My orders" before sending it again.

## Exactly-once settlement

The queue may deliver a trade more than once, but the money moves only once:

1. The publisher marks a trade as sent only after Redis accepted it. After a
   crash it can send the trade again, but it cannot lose it.
2. The consumer confirms a message (`XACK`) only after the money has moved.
3. The trade ID is the primary key of `settled_trades`. It is inserted in the
   same transaction as the money movement. A repeated trade inserts nothing and
   is ignored.
4. The ledger is double-entry: every movement has an opposite one.

A message that cannot be read goes to the `trades-dead` stream. To check the
money: `GET http://localhost:3002/trades/reconciliation`.

Indexes: orders by owner, and by instrument and status; trades by buyer, seller, time and publish state;
settled trades by time; ledger entries by user and by trade.

## Why Redis

One tool does three jobs (owner locks, trade queue, live signals), so there is
less to run. Kafka or RabbitMQ would add one more service, and this project
does not need their scale. Redis writes every change to disk (`appendfsync
always`), so queued trades survive a restart.

**Order guarantees:** a Redis Stream keeps messages in the order they were
added. There is one stream per instrument, only one publisher works at a time,
and the consumer stops at the first failed message. The publisher sends trades
by their time. Trades with the same millisecond (for example, from one big
order) have no fixed order between them. This does not change any balance,
because settlement only adds and subtracts.

## Security and monitoring

- JWT access and refresh tokens. Users can cancel only their own orders and see
  only their own wallet.
- Input is validated: price 0.01 to 1,000,000,000, quantity up to 10,000,000.
  At most 10 new orders and 10 cancels per second, and 100 waiting orders, for
  one user.
- JSON logs with one trace ID from the order to the money movement.
- `/metrics` on the engines and settlement, and the `/status` page on the
  website.

## Problems found

Problems 1-14 were in the starter code. Problem 15 was in my own change.

| # | Problem | How it was fixed | Proof |
|---|---|---|---|
| 1 | The self-trade test always passed (`toBeTruthy`) | It now checks that there are no trades and both orders stay | `self-trade.spec.ts` |
| 2 | Anyone could cancel another user's order | The order is searched by ID and owner; other orders give 404 | `cancel-order.spec.ts` |
| 3 | Two orders at the same time used the same old book, so one order was filled twice | One queue per instrument | `concurrency.spec.ts` |
| 4 | A later buy order could overtake a cancel and trade with the cancelled order | Orders and cancels take their place in the queue as they arrive | `concurrency.spec.ts` |
| 5 | Cancel took the instrument from the URL, so a wrong value left the order in the book | The instrument is read from the saved order | the parameter was removed |
| 6 | A waiting order was not updated in the database after a trade | All changed orders are saved together | `fill-persistence.spec.ts` |
| 7 | Cancel set the remaining quantity to 0, so the order looked fully filled | The remaining quantity is kept | `fill-persistence.spec.ts` |
| 8 | After a restart the book was empty, but open orders stayed in the database | The new owner loads open orders from the database | chaos test |
| 9 | The website did not get book updates and could not notice it; the book showed other users' IDs | Updates after every change with sequence numbers; only price and quantity are public | `live-book.spec.ts` |
| 10 | The Redis lock had no TTL, release was not atomic, and the lock was not used | TTL, renewal, Lua scripts, epoch in the database | `redis-lock.spec.ts`, `ownership.spec.ts` |
| 11 | `POST /trades/settle` had no authorization, so anyone could move money once settlement worked | Removed; trades come only from the queue | the route was removed |
| 12 | No sensible limits for price and quantity; big numbers lost precision | Limits, error 400 | `order-limits.spec.ts` |
| 13 | The website did not send the token, and every error became 400 | Login page, real status codes | manual check in the browser |
| 14 | `docker compose up` could not build the frontend | Fixed the code, added `.dockerignore` | CI job `docker` |
| 15 | If the last book update was lost, the website stayed old | Publish is retried; the newest sequence number is sent again every 5 seconds, and a page which is behind asks for the whole book | `feed-recovery.spec.ts` |

## Found later in code review

After the main work I went through the code again, one feature at a time.

| # | Problem | How it was fixed | Proof |
|---|---|---|---|
| 1 | Anyone, without login, could ask for the book of a made-up instrument, and an engine took ownership of it (a Redis key, a timer and a database row) | A book with no orders is returned empty and nothing is created | `book-read.spec.ts` |
| 2 | Two registrations with the same email at the same time gave error 500 | The unique index decides; the second one gets 409 | `register.spec.ts` |
| 3 | `Alice@mail.com` and `alice@mail.com` were two accounts | Emails are saved in lower case | `register.spec.ts` |
| 4 | Passwords longer than 72 bytes were silently cut by bcrypt | They are refused | `register.spec.ts` |
| 5 | Without `.env` the engine started with token secrets that everybody knows | It does not start without the secrets | `register.spec.ts` |
| 6 | The "Register" button did not check the form fields | The browser checks them first | manual check in the browser |
| 7 | A double click on "Submit" could place two orders | The button is off while the order is sent | manual check in the browser |
| 8 | The order form did not accept `230,5` or `aapl` | A comma works as a dot, letters become capital | manual check in the browser |
| 9 | With Redis down a new order got error 500 | It gets 503 (try again) | manual check |
| 10 | One user could leave any number of orders waiting in memory, and "My orders" showed only the last 100, so older ones could not be cancelled | At most 100 waiting orders (error 409); all of them are listed | `open-orders.spec.ts` |
| 11 | One anonymous WebSocket could subscribe to any number of instruments and never left them, which loaded the database and Redis | One connection watches one instrument, at most 20 subscriptions in 10 seconds | `subscribe.spec.ts` |
| 12 | Cancel had no limit, and every request went to the database | At most 10 cancels per second for one user, counted apart from new orders | `rate-limit.spec.ts` |
| 13 | A cancelled order could come back to "My orders" for a moment, when an old answer arrived late | Old answers are ignored | manual check in the browser |
| 14 | A double click on "Cancel" showed an error | The button is off while the order is cancelled | manual check in the browser |
| 15 | Some errors were in English on the Ukrainian website | Translated | `concurrency.spec.ts` |
| 16 | Anyone could call the settlement `/status` many times; every call read the whole history, so the wallet answered 503 and trades waited | One check at a time, `/status` keeps its result for 30 seconds | `reconciliation-load.spec.ts` |
| 17 | The queue moved at most 200 trades per second | After a full batch the next one starts at once | `trade-publisher.spec.ts`, `settlement.spec.ts` |
| 18 | With Redis down the wallet ticket answered 500 after 10 seconds | 503 after 2 seconds | manual check |
| 19 | Redis and Postgres were open to the whole local network, so anyone there could write a made-up trade into the queue and get money | Their ports are open only to the same computer | manual check |
| 20 | An engine stopped under load could take instruments again while stopping, so the other one had to wait 10 seconds | A stopping engine takes no new instruments | `ownership.spec.ts` |
| 21 | With Redis down the order book answered 500 after 28 seconds | 503 at once | manual check |
| 22 | The first engine did not start again after a crash | `restart: on-failure` | manual check |
| 23 | With many books, 70 requests per second to `/status` made a new order 40 times slower | The answer is built once per second for everybody | `status.spec.ts` |
| 24 | With Redis down (settlement) or Postgres down (engine), `/status` and `/metrics` answered 500, so the page said a running service was down | They show what they can, the rest is "unknown" | `status.spec.ts`, `reconciliation-load.spec.ts` |
| 25 | With Redis down the logs filled with plain text lines | One JSON line when the connection is lost and one when it is back | manual check |
| 26 | A request whose client gave up was not logged, and monitoring requests filled the log | It is logged as `aborted`; successful `/status` and `/metrics` are not logged | `logging.spec.ts` |
| 27 | Docker logs had no size limit | At most 3 files of 10 MB for a container | manual check |

Also changed:

- Registration saves the user once, not twice.
- Token secrets are read in one place.
- The website takes the cookie lifetime from the token, so only the engine
  decides it.
- The live book gets only the changed price levels, not the whole book every
  time.
- New indexes make "My orders" and the count of waiting orders fast for a user
  with a long history.
- "My orders" and the status page do not ask the server while the tab is hidden.

## Chaos test

```bash
# higher limits, or the test stops at 10 orders per second and 100 waiting orders
ORDER_RATE_LIMIT=1000 MAX_OPEN_ORDERS=100000 docker compose up --build -d
node scripts/chaos-test.mjs
```

8 clients send orders to both engines. At second 5 the owner of the instrument
is killed (`docker compose kill`), at second 25 it is started again.

The test then checks that:
- no accepted order is lost or doubled;
- the filled quantity equals the sum of the trades;
- every trade is settled exactly once, and the wallets are correct;
- the order book equals the open orders in the database.

**Before the fixes** (first commit, checked by hand): there was no failover.
After a restart the book was empty, although open orders were still in the
database, so a new order could not find its match.

**After the fixes:** 5 runs with about 2,500 orders passed. The new owner
accepted orders after about 8 seconds. Without loading the book from the
database, this test fails.

**Not tested:** failure of Redis, PostgreSQL or settlement under load.

## Not done, or what I would do differently

- **No load balancer.** The website talks only to the first engine. If it dies,
  the second engine takes over the instruments, but only its API (port 3011)
  can be used.
- No money check before an order, so a balance can be negative.
- A logged-in user can create new instruments by placing orders, and an engine
  keeps each of them. A list of allowed instruments would stop this.
- No idempotency key for orders, so sending again after 504 can make a second
  order.
- The database schema is created by TypeORM `synchronize`. A real project needs
  migrations.
- Prices and quantities are JavaScript numbers with limits. Integers or a
  decimal library would be safer.
- Only one settlement instance is supported, and old queue messages are never
  deleted.
- Not protected enough for real use: `/status`, `/metrics` and reconciliation
  need no login, CORS allows any site, login attempts are not limited, and up
  to 20 orders can pass at the border of two seconds. The secrets in
  `.env.example` are public, so a real server needs its own.
- Settlement trusts the queue, and Redis has no password.
- No automatic test for the frontend reconnect logic.
