# Mini Exchange

A small exchange. You place a limit order to buy or sell, the matching engine
looks for the other side, and the settlement service moves money and instruments
between the two wallets.

| Part | Folder |
|---|---|
| Matching engine, 2 instances (NestJS): login, orders, order book, WebSocket | `apps/matching-engine-service` |
| Settlement (NestJS): wallets, ledger, reconciliation | `apps/settlement-service` |
| Website (Next.js) | `apps/frontend` |
| nginx: the entrance to the website and to both engines | `apps/gateway` |
| Script which makes the keys on the first start | `apps/keys` |
| PostgreSQL and Redis | `docker-compose.yml` |

## How to run

```bash
docker compose up --build
```

- Website: http://localhost:3000
- API: http://localhost:3001 (nginx, it passes requests to a working engine)
- Each engine directly, only from the same computer: http://localhost:3010 and
  http://localhost:3011
- Settlement, only from the same computer: http://localhost:3002
- Swagger, only from the same computer: http://localhost:3010/docs (engine) and
  http://localhost:3002/docs (settlement)

Demo data (needs Node 18 or newer):

```bash
node scripts/seed-demo.mjs
```

It creates `alice.demo@example.com` and `bob.demo@example.com`, both with the
password `demo-password-123`, and some orders for AAPL, TSLA and BTC. To be both
users at once, open the second one in a private window.

### Settings

Every service has a `.env.example`, and Docker uses it as it is. To change
something, create a `.env` in the same folder, its values win. You need Docker
Compose 2.24 or newer for this.

- Keys are not settings. The `keys` job in `docker-compose.yml` makes random ones on
  the first start and keeps them in Docker volumes: two key pairs for the tokens,
  the secret between the engine and settlement, and the passwords of Redis and
  PostgreSQL. `docker compose down -v` deletes them together with the database. New token keys log everybody out.
- To start a service without Docker, run
  `node apps/keys/make-keys.mjs keys keys keys keys`
  and set `TOKEN_KEYS_DIR` and `WALLET_SECRET_FILE` (the file `wallet-secret`). If
  Redis has a password, also set `REDIS_PASSWORD_FILE`. The password of PostgreSQL goes to
  `DATABASE_PASSWORD`, for settlement `LEDGER_DATABASE_PASSWORD`.
- `FORWARD_SECRET` (the engines use it to talk to each other) can stay empty,
  then a random one is made and shared through Redis.
- `INSTRUMENTS` is the list of instruments which take new orders. The buttons of the
  website are in `apps/frontend/lib/instruments.ts`.
- `LOGIN_ATTEMPTS`, `LOGIN_ATTEMPTS_PER_ACCOUNT`, `LOGIN_ATTEMPTS_PER_ADDRESS`,
  `LOGINS_PER_ACCOUNT` and `REGISTRATIONS_PER_ADDRESS` are described in "Login attempts".
- To open the website from another computer, set `NEXT_PUBLIC_WS_URL` before the
  build, for example `ws://192.168.1.10:3001`. The host must be the same as in the
  address of the website. If they are on different domains, also set
  `WEBSITE_ORIGINS` for the engine.

PostgreSQL listens on `localhost:5433`, user and database `exchange`. To see its password:

```bash
docker compose exec exchange-db cat /keys/database/database-password
```

A database made by an older version had the public password `exchange`. The job
`database-password` changes it on the next `docker compose up`, the data stays.

### Login attempts

| What is counted | Limit |
|---|---|
| Wrong passwords for one email from one address | 5 in 15 minutes |
| Wrong passwords for one email from all addresses | 30 in an hour |
| Wrong passwords from one address for all emails | 30 in 15 minutes |
| Logins with the right password to one account from one address | 30 in 15 minutes |
| New accounts from one address | 20 in an hour |

Above the limit the answer is 429 with `Retry-After`, also for the right password.
The counters are in Redis, so both engines share them. An attempt is counted
before the password is checked, so requests sent at the same moment don't get
around the limit.

nginx writes the address of the user into `X-Forwarded-For` and replaces a made-up
one. The website passes it to the engine through port 3003 of nginx, which is open
only inside Docker. Don't publish the ports of the website or of an engine
directly: then a private address could make the header up. Docker Desktop hides
the real addresses, so on a Mac all users look like one address.

### Database tables

The tables are changed only by migrations, in `src/database/migrations` of each
service. They run when the service starts, each one once. If several instances
start together, one does the work and the others wait.

To change a table, change its entity class, add a migration with a newer number
and put it into the list in `database.config.ts`. `migrations.spec.ts` fails if
the class and the tables are different.

### Tests

```bash
docker compose up -d --wait exchange-db redis
export REDIS_PASSWORD=$(docker compose exec -T redis cat /keys/redis/redis-password)
export TEST_DATABASE_PASSWORD=$(docker compose exec -T exchange-db cat /keys/database/database-password)
cd apps/matching-engine-service && npm ci && npm test
cd ../settlement-service && npm ci && npm test
cd ../frontend && npm ci && npm test
```

The tests of the engine and settlement need Node 24.11 or newer: Nest 12 consists of ES
modules, which Jest cannot load before Node 24.9, and TypeORM 1 supports Node 24 from
24.11.

The tests use Redis database 15, so they don't touch the queues of a running
stack. The website tests need no Docker: `live-book.spec.tsx` opens the order book
page in jsdom, breaks its WebSocket and checks what the user sees. GitHub Actions
runs lint, type check, tests, build and the chaos test on every push and pull request.

## Data path

```
order (HTTP)
  -> matching engine   saves the order and its trades in one transaction
  -> publisher         puts every new trade into the queue
  -> Redis Stream      one stream for each instrument
  -> settlement        moves money and instruments, once for each trade
  -> Redis Pub/Sub     "these two balances changed"
  -> WebSocket         the wallet page loads the new balance
```

A new or cancelled order also makes the wallet page load again: it changes what is
reserved.

## Order book consistency

There is a single writer: only one engine works with an instrument at a time. It
is called the owner.

The owner keeps the book in memory and takes the orders of one instrument one by
one, in the order they came. Two orders can never be matched against the same old
book. The better price goes first, and with the same price the older order goes
first. Orders of the same user are never matched with each other.

If a request comes to the other engine, that engine passes it to the owner.

The new order, the orders it matched and the trades are saved in one database
transaction. The book in memory changes only after that, so it is never ahead of
the database.

The website gets the full book once, and then only the price levels which
changed. The first change goes out at once, the ones within the next 50 ms go out
together. Every change has a number. If the page sees a gap, or reconnects, it
asks for the full book again and shows `stale` or `reconnecting` meanwhile.

The list of last trades is checked by the server. Every 5 seconds it compares the
number of the last trade it sent with the database, and sends what was missed.

### When the database is slow or frozen

Orders of one instrument wait for each other, so one stuck query would stop all of them.
That is why every wait has a limit:

| What | Limit | Answer |
|---|---|---|
| Requests in the queue of one instrument | 200 | 503 at once |
| Waiting in the queue | 4 s | 503, the order will not run later |
| One query of the engine | 4 s, 5 s if PostgreSQL is silent | 503 for reading, 504 "check your orders" for saving |

If PostgreSQL is silent, the connection is closed, so the unfinished
transaction is cancelled. Giving the connection to the next request would be dangerous: that request
would save the refused order together with its own.

Settlement has the same limit for a query, only reconciliation can take 60 s.
Migrations have no limit.

A frozen Redis is silent too. Orders, cancels and logins need its counters, so after
1 second they get 503, and nothing is saved. Own orders and the wallet can still be
read. The order book too, but only for about 10 seconds: then the owner can't be sure
that it is still the owner, and the answer is 504 until Redis is back.

### Under load

Measured on one computer with 8 cores, everything in Docker: 60 users, 3 instruments
with 2,000 waiting orders each, 100 open order books, 80% new orders, the rest cancels
and reads.

| Requests per second | Half of the orders answered within | 95% within | Refused with 503 |
|---|---|---|---|
| 100 | 10 ms | 19 ms | 0 |
| 200 | 15 ms | 54 ms | 0 |
| 300 | about 2 s | 3.4 s | 16-20% |

The limit is one processor core of the engine which owns the instruments. Above it
requests get 503 and can be sent again. In this test no accepted order was lost, no
refused one was saved, and all 100 books were equal to the database in the end.

## Failover

The owner holds a key `owner:<instrument>` in Redis. The key lives 10 seconds and
is renewed every 3.3 seconds.

If the owner crashes, nobody renews the key and it disappears. The next request
on the other engine takes the key, loads the open orders from the database and
continues. If somebody has the book open, their engine also checks every 5
seconds, so it doesn't have to wait for a new order.

**How long an instrument can be down:**

- the owner crashed: up to about 10 seconds (8 in the chaos test);
- the owner hangs but is still alive: 11 seconds, measured with `docker pause`.
  Its open transaction keeps a row locked, and Postgres closes it after 3 seconds
  of silence;
- the owner was stopped normally: it gives the keys back at once.

New orders get error 503 or 504 during this time.

**How the website finds a working engine.** The website and the browser know only
nginx. It sends everything to the first engine, and to the second one while the
first does not answer. The second one is only a reserve: with requests to both in
turn, two orders sent together could change places on the way. An order is passed
to the second engine only if the first never got it. If it was already sent, the
answer is 504, never a second try.

**Split brain.** An old owner may not know yet that it lost the key. So every new
owner gets a bigger number (epoch) in the database, and every write checks this
number in the same transaction. The old owner can't save anything.

**Lost or double orders.** An accepted order is already in the database, so it
can't be lost. After 503 the order was not saved, you can send it again. After
504 nobody knows: the owner got the request but didn't answer, or the database
didn't confirm the save. The website then asks the user to press "Подати" again, see
"Orders sent again".

## Exactly-once settlement

The queue may deliver a trade twice, but the money moves once:

1. The publisher marks a trade as sent only after Redis took it. After a crash it
   may send the trade again, but it won't lose it.
2. Settlement confirms the message (`XACK`) only after the money moved.
3. The trade ID is the primary key of `settled_trades` and is saved in the same
   transaction as the money. A repeated trade changes nothing.
4. The ledger is double-entry, every movement has an opposite one.

A message which can't be read goes to the `trades-dead` stream.

**Lost trades.** Redis can lose its data, or a message can be broken. So once a minute
the engines look for trades which were sent more than 5 minutes ago and are still not
settled. If nothing waits in the queue of that instrument, they are sent again with the
data from PostgreSQL. A trade which was settled after all changes nothing, see point 3.
While settlement is stopped, its trades wait in the queue and are not sent again.

**Starting funds:** every user gets 1,000,000 of money, 1,000 AAPL, 1,000 TSLA and
10 BTC, so there is something to buy with and something to sell. Settlement gives
them when the user opens the wallet, or before the first trade of the user is
settled. The user ID is the primary key of `starting_funds`, so nobody gets them
twice. In the ledger they come from the account `$BANK`, so every asset still sums
to zero.

## Own orders

Orders of one user never trade with each other. If a new order would reach an own one,
it gets 409 and nothing is saved, so the highest buy price in the book always stays
below the lowest sell price. If better offers of other people fill the order before
that, it is accepted as usual.

## Orders sent again

If the answer to an order gets lost, nobody knows whether it was saved. So a client can
give every order its own `clientOrderId`. The same order with the same ID is not placed
again, the answer is the same as the first time. The same ID with another order gets
409.

The website does it: if there was no answer, press "Подати" again. A changed order, or
the next one after an accepted order, gets a new ID. A unique index on the user and the
ID keeps two copies apart even if they come at the same moment.

## Reserved funds

Before an order is saved, the engine counts what the user can still spend:

```
available = wallet - waiting orders +/- trades which are not settled yet
```

If it is not enough, the answer is 409 and nothing is saved. The wallet page shows
available and reserved funds, counted by the same query.

- A buy order reserves price × quantity of money, a sell order the instrument
  itself. If a buy order trades for a better price, the difference is free at once.
- There is no separate number for reserved funds, so it can't get out of step with
  the orders. After a cancel nothing has to be given back.
- The wallet changes a moment after the trade, so trades which are still on their way
  are counted too. Otherwise the same money could be spent twice in between.
- The check runs in the transaction which saves the order, and orders of one user wait
  for each other there (`pg_advisory_xact_lock`). Two orders for different
  instruments can't both spend the same money, even on two engines.
- A background job marks settled trades, so the check doesn't read the whole history.
- The engine reads the wallets, but only settlement changes them. Both services must use
  the same database.

**Reconciliation:** `http://localhost:3002/trades/reconciliation`, or for one
period add `?from=2026-01-01&to=2026-02-01`. It compares price × quantity of the
trades with the money that really moved, and wallets with the ledger. It also
looks for trades which were never settled (older than a minute) and for settled
trades which the engine doesn't have. Only one check runs at a time, another one
gets 503.

**Indexes:** orders by owner, and by instrument and status; trades by buyer,
seller, time and publish state; settled trades by time; ledger entries by user
and by trade. Wallets are found by their primary key, which starts with the user.

## Why Redis

The project needs locks, a queue and live messages, and Redis can do all three.
Kafka or RabbitMQ would be one more service to run, and this project is too small
for it. Redis writes every change to disk (`appendfsync always`), so queued trades
survive a restart.

**Memory.** Settled trades stay in the queue for an hour, then settlement removes
them. A trade which is not settled yet is never removed. Redis can use 256 MB. When
that is full, it refuses new data and deletes nothing: trades wait in PostgreSQL, and
settlement can still empty the queue.

**Order of events.** Every trade has a number inside its instrument: 1, 2, 3... The
owner gives it in the transaction which saves the trade, while the row of the
instrument is locked, so two engines can't give the same number and there are no
gaps. Time is not enough for this: one order can make many trades in the same
millisecond, and the clocks of two engines can differ.

There is one stream for each instrument, a Redis Stream keeps the order in which
messages were added, and only one publisher works at a time and sends trades by
number. Settlement stops at the first trade which failed. If a number is missing or
comes too early, it writes a warning and counts it in `trades_out_of_order_total`.

The order book itself doesn't depend on the queue. Orders are put in order by the
owner, the queue gets only finished trades.

## Security and monitoring

- Access token lives 15 minutes, refresh token 7 days and works once.
- Tokens are signed with a private key (ES256) and checked with the public one. A
  service with a missing, broken or weak key doesn't start.
- Every login has its own row in `sessions`, so devices don't log each other out.
  Every request checks that the session still exists, so after a logout its access
  token stops at once. If a used refresh token comes again after more than 10
  seconds, somebody has a copy, and the session is closed.
- Once an hour expired sessions are deleted, and only the 20 used last are kept for
  one user.
- You can cancel only your own orders and see only your own wallet.
- The website refuses changes sent by another site (header `Origin`), and nobody can
  show it inside a frame. The browser runs only scripts with a one-time code
  (`Content-Security-Policy`), and pages can send data only to the website and to
  the live book.
- Other sites cannot call the API or open the WebSocket from a browser.
- Input is checked everywhere: price from 0.01 to 1,000,000,000, quantity up to
  10,000,000.
- In any 1,000 ms one user can send 10 orders and 10 cancels and read own orders,
  a book or the wallet 30 times (`READ_RATE_LIMIT`). At most 100 orders of one
  user can wait in the books.
- The live book needs no login, so nginx keeps at most 200 open WebSockets from
  one address and 2,000 in total, above that the answer is 429. Long polling is
  switched off. One connection can subscribe 20 times in 10 seconds, all connections
  of one address together 300 times (`SUBSCRIBES_PER_ADDRESS`), and a message from a
  client can be at most 4 KB.
- Logs are JSON, one trace ID goes from the order to the money movement.
- `/metrics` and `/status` of the engines and settlement, Swagger and
  reconciliation need no login, so they are reachable only from the same computer:
  settlement on port 3002, the engines on 3010 and 3011. nginx answers 404 to
  them on port 3001.
- Redis and PostgreSQL have random passwords, made on the first start. Only the engines
  and settlement can read them.
- The website, nginx, the engines and settlement run without the special rights of root
  (`cap_drop`, `no-new-privileges`) and with at most 1 GB of memory each.
- The website container is in its own network. It reaches nginx, the engines and
  settlement, but not PostgreSQL, Redis or the internet.
- The website, the engines and settlement don't run as root, and their images have no
  sources and no development tools.
- After a crash or a restart of Docker every container starts again. The services
  wait until PostgreSQL and Redis answer, and `docker compose ps` shows which
  containers are healthy.
- The status page of the website is open to everybody and shows only totals and
  best prices, nothing about users.
- `npm audit --omit=dev` finds nothing in the website, the engine and settlement.

## Problems found

### In the starter code

The problems from the task are here: concurrency (3, 4), the lock (10), another
user's order (2), a website which is behind and doesn't notice it (9, 16) and a
test which always passes (1).

| # | Problem | Fix | Proof |
|---|---|---|---|
| 1 | The self-trade test always passed (`toBeTruthy`) | It checks that there are no trades and both orders stay | `self-trade.spec.ts` |
| 2 | Anyone could cancel another user's order | The order is searched by ID and owner, otherwise 404 | `cancel-order.spec.ts` |
| 3 | Two orders at the same time used the same old book, one order was filled twice | One queue for each instrument | `concurrency.spec.ts` |
| 4 | A later order could overtake a cancel and trade with the cancelled order | Orders and cancels take a place in the queue when they come | `concurrency.spec.ts` |
| 5 | Cancel trusted the instrument from the URL, a wrong one left the order in the book | It is read from the saved order | steps below |
| 6 | A waiting order was not updated in the database after a trade | All changed orders are saved together | `fill-persistence.spec.ts` |
| 7 | Cancel set the remaining quantity to 0, as if the order was filled | The remaining quantity is kept | `fill-persistence.spec.ts` |
| 8 | After a restart the book was empty, but the orders were still open in the database | A new owner loads them | `restore-book.spec.ts`, chaos test |
| 9 | The website got no book updates and couldn't notice it. The book also showed user IDs | Every change has a number, only price and quantity are public | `live-book.spec.ts` |
| 10 | The Redis lock had no TTL, its release was not atomic, and nobody used it | TTL, renewal, Lua scripts, epoch in the database | `redis-lock.spec.ts`, `ownership.spec.ts`, `two-owners.spec.ts` |
| 11 | `POST /trades/settle` was open to everybody | Removed, trades come only from the queue | steps below |
| 12 | No limits for price and quantity, big numbers lost precision | Limits, error 400 | `order-limits.spec.ts` |
| 13 | The website didn't send the token, and every error became 400 | Login page, real status codes | steps below |
| 14 | `docker compose up` couldn't build the website | Fixed the code, added `.dockerignore` | CI job `docker` |
| 15 | Another websocket address had no effect in Docker | It is passed to the build | steps below |
| 16 | When the engine hung, the page showed an old book as `live` for 45 seconds | A ping every 5 seconds, the page notices in 10 | `heartbeat.spec.ts` |

### Found during development

These were found later, while testing the changes.

| # | Problem | Fix | Proof |
|---|---|---|---|
| 17 | If the last book change was lost, the page stayed old | The engine retries, and repeats the last number every 5 seconds | `feed-recovery.spec.ts` |
| 18 | A new owner could start with a smaller book number, so its updates were refused | Numbers start from epoch × 1,000,000,000 | `restore-book.spec.ts` |
| 19 | Reconciliation said `ok` when a trade was never settled | It also reads the trades of the engine | `settlement.spec.ts` |
| 20 | Tests read the queues of a running stack and could confirm a real trade | Tests have their own Redis database | steps below |
| 21 | An order which filled about 7,000 small ones failed | Trades are inserted in parts, in one transaction | `trade-persistence.spec.ts` |
| 22 | After a lost answer the website said "unavailable", so people could send the order twice | 504 "check your orders" and a 10 s timeout | steps below |
| 23 | `ORDER_RATE_LIMIT=10/s` silently turned the limit off | The engine doesn't start and names the wrong setting | `env.spec.ts` |
| 24 | The engine could die after saving an order but before publishing the book | Books which somebody watches are checked every 5 seconds | `feed-recovery.spec.ts` |
| 25 | The secret between the engines was in `.env.example`, with it anyone could skip the rate limit | A random one by default | `forward-secret.spec.ts` |
| 26 | Docker read only `.env.example` and ignored `.env` | `.env` is read after it | steps below |
| 27 | Reconciliation said `ok` when settlement had a trade which the engine didn't | Both sides are compared | `settlement.spec.ts` |
| 28 | A hung engine kept a row locked, and the new owner waited with no limit | Postgres closes a transaction which is silent for 3 seconds | `two-owners.spec.ts` |
| 29 | A book with more than about 110,000 orders couldn't be loaded by a new owner | The newest time is searched one by one, not with `Math.max(...all)` | `restore-book.spec.ts` |
| 30 | Reconciliation with a very old date gave 500 | It gives 400 | `reconciliation-dates.spec.ts` |
| 31 | If the database saved an order but the connection broke before its answer, the user got 500 and could send the order again | 504 "check your orders", the real error goes to the log | `ownership.spec.ts` |
| 32 | The order form checked nothing, for a wrong price the user saw a list of technical errors from the engine | The form checks the fields before sending, the engine still checks them again | steps below |
| 33 | A very small quantity was shown as `1e-8` | It is shown as `0.00000001` | steps below |
| 34 | While the database was down, the engine answered 500 and the user didn't know what to do | 503 "try again", the order was not saved | `database-down.spec.ts` |
| 35 | The website knew only the first engine. When it died, the second one took the instruments, but the website stayed down | nginx passes requests to an engine which works | steps below |
| 36 | TypeORM changed the tables itself (`synchronize`). A changed column type or an older version of the code deleted the data of the column | Migrations | `migrations.spec.ts` |
| 37 | Trades of one order had the same time, so they came to the queue in a random order | Every trade has a number inside its instrument | `trade-order.spec.ts`, chaos test |
| 38 | If the engine died after saving a trade but before announcing it, people who watched the book never saw the trade | The server finds missed trades by their numbers and sends them | `trade-tape.spec.ts` |
| 39 | Passwords could be guessed without a limit, about 60 per second. Anybody could also create any number of accounts | Limits for wrong passwords and new accounts, shared by both engines | `auth-limit.spec.ts` |
| 40 | Login answered in 4 ms for an unknown email and in 62 ms for a registered one, so the time showed who has an account | The password is compared in both cases | `login-time.spec.ts` |
| 41 | A login on a phone ended the session on a computer: a user had only one place for a refresh token | Table `sessions`, one row for every login | `sessions.spec.ts` |
| 42 | After a logout the access token worked for up to 15 minutes, also for new orders | Every request checks the session | `sessions.spec.ts` |
| 43 | The services started with the secrets from `.env.example`. Whoever read them could change the time inside a token, or read any wallet on the port of settlement if they knew the user ID | Random keys, made on the first start | `token-keys.spec.ts`, `wallets.spec.ts` |
| 44 | A hidden form on another site could log the user in to the account of somebody else, and the next orders went there | Changes are accepted only from our own pages | `proxy.spec.ts` |
| 45 | Another site could show the exchange in a frame, call the API and open the WebSocket | Security headers, no CORS, a check of `Origin` | `proxy.spec.ts`, `websocket-origin.spec.ts` |
| 46 | Anybody on the network could read the metrics, the API description, the state of the services and the reconciliation, which reads the whole history | These are reachable only from the same computer | steps below |
| 47 | Anybody could open any number of WebSockets without a login, and a user could read without a limit | Limits in nginx and in the engines | `read-limit.spec.ts`, steps below |
| 48 | The rate limit was counted by calendar seconds, so 20 requests passed within 0.3 s when a new second started between them | The last 1,000 ms are counted | `rate-limit.spec.ts` |
| 49 | An order with a made-up name created a new instrument: a database row, a Redis key and a book in memory | Only instruments from the list take orders, otherwise 400 | `instruments.spec.ts` |
| 50 | Anybody could buy without money and sell what they didn't have, balances went below zero | Starting funds and a check before every order | `funds.spec.ts`, `settlement.spec.ts` |
| 51 | After a lost answer the same order could be placed twice | An ID from the client, `clientOrderId` | `repeated-order.spec.ts`, `submit-order.spec.tsx` |
| 52 | Own orders didn't trade, but both stayed in the book, with the buy price above the sell price | An order which would meet an own one is refused | `self-trade.spec.ts`, `funds.spec.ts` |
| 53 | Redis had no password, and every service ran as root | A random password, and the user `node` | steps below |
| 54 | Settled trades stayed in the queue forever, until the memory is full | Removed after an hour, unfinished ones stay | `settlement.spec.ts` |
| 55 | With its memory full Redis refused `XGROUP CREATE`, which settlement called before every read, so the queue could never be emptied | The group is created only when it is missing | steps below |
| 56 | With a frozen database orders waited without a limit. The user saw "no answer", and the order was saved later | A limit for the queue and for every query | `instrument-queue.spec.ts`, `frozen-database.spec.ts`, steps below |
| 57 | If Redis lost its data or a message was broken, the trade was never settled | The engines find such trades and send them again | `lost-trades.spec.ts` |
| 58 | With a frozen Redis an order waited for the rate limit. The user got 504 after 8 s, and the order was saved when Redis came back. A login waited too | A limit of 1 s, then 503 | `frozen-redis.spec.ts`, steps below |
| 59 | Trades went to the queue one by one inside a transaction. With a slow Redis it took longer than the 3 s which PostgreSQL allows, so nothing was marked and the same trades were sent again and again | The whole batch is sent as one step | `lost-trades.spec.ts` |
| 60 | For every order the whole book was copied, sorted and sent to everybody who watched it. At 200 requests a second half of the orders waited more than 2 s | Only orders with a fitting price are sorted, updates go out at most every 50 ms | `matcher.spec.ts`, `book-announcer.spec.ts`, `live-book.spec.ts` |
| 61 | Every viewer who asked for a book took a place in the queue of the orders, and this needs no login. With 3000 price levels and 190 WebSockets asking again and again, 200 of 222 orders got 503 | Viewers get the last book which was sent, without the queue | `subscribe.spec.ts` |
| 62 | While the database was down, a new viewer got no book, although the engine had it: the trades were read first, and their error stopped the answer | The book goes first. The trades are sent when the database is back | `trade-tape.spec.ts`, steps below |
| 63 | The container of the website could open PostgreSQL and Redis, and the password of PostgreSQL is public. Breaking into the website was enough to get all the data | Separate networks in `docker-compose.yml`, the one of the website has no way out | steps below |
| 64 | The limit of subscribes was only for one connection, and one address can open 200. They got 3,420 full books of 3,000 price levels in 9 seconds | A limit for the whole address, 300 in 10 seconds | `subscribe.spec.ts` |
| 65 | After a bug in the website itself the browser got its internal text (`Cannot read properties of null...`), and the log got nothing | The user sees a general text, the error with its stack goes to the log | `error-response.spec.ts` |
| 66 | Answers with tokens, wallets and orders did not forbid a browser or a proxy to keep a copy | `Cache-Control: no-store` in every answer of the engines and of `/api` of the website | `no-store.spec.ts`, steps below |
| 67 | The password of PostgreSQL was `exchange`, in the repository | A random one. An older database gets it on the next start, without losing data | `token-keys.spec.ts`, steps below |
| 68 | Logins with the right password had no limit. 474 logins in 8 seconds made 474 rows in `sessions` | 30 in 15 minutes for one account and address | `auth-limit.spec.ts` |
| 69 | While the website was down, its open pages showed `Unexpected token...`: nginx answers with a plain text, and they expected JSON | A clear text. After an order the user can press the button again, a second order is not placed | `ask.spec.ts` |
| 70 | Every request to `/api/status`, which needs no login, made three more requests to the services | Everybody who asks within a second gets the same answer | `status-route.spec.ts` |
| 71 | For every update Redis decoded the whole stored book, and every 5 seconds the engines loaded it, only to compare one number | The number is stored separately, and the levels of an unchanged book are counted once | `stored-book.spec.ts`, `live-book.spec.ts` |
| 72 | The first start of a new installation logged the error `relation "trades" does not exist`: settlement was ready before the engine | Settlement waits with the first check until the engine has made its tables | `reconciliation-load.spec.ts` |

### How to reproduce

Where the table names a test, the test repeats the problem. The rest is here.
"Starter code" means the first commit.

- **1**: remove `!sameOwner` in `matcher.ts`. The old test still passes, the new
  one fails.
- **5** (starter code): place a sell order for `ABC`, then call
  `DELETE /orders/<id>?instrument=XYZ`. The order is `cancelled`, but
  `GET /orders/book?instrument=ABC` still shows it.
- **11** (starter code): call `POST http://localhost:3002/trades/settle` without a
  token. You get 400 about the body, not 401.
- **13** (starter code, after the fix of 14): send an order from `/orders`.
  `/api/orders` answers 400 with the 401 of the engine inside.
- **14** (starter code): `docker compose build frontend` stops on the lint error
  `react/no-unescaped-entities`.
- **15** (starter code, after the fix of 14): build the website with another
  `NEXT_PUBLIC_WS_URL`. The browser code still has `ws://localhost:3001`.
- **20**: remove `setupFiles` for Jest in `package.json` of settlement and run the
  tests while the stack is running. Both read the same queues.
- **22**: run `docker compose pause matching-engine-service` and send an order from
  the website. After 8 seconds it says that there was no answer. Before the fix there was
  no time limit.
- **51**: after that run `docker compose unpause matching-engine-service` and press
  "Подати" again. "My orders" shows one order, before the fix there were two.
- **26**: put `ORDER_RATE_LIMIT=5` into
  `apps/matching-engine-service/.env`, start the stack and run
  `docker compose exec matching-engine-service printenv ORDER_RATE_LIMIT`. Before
  the fix it printed `10`.
- **32**: type `abc` as the price on `/orders`. Before the fix there were four
  errors in English, now it is one clear message.
- **33**: buy `0.00000001` of something and look at the last trades on
  `/orderbook`.
- **35**: open `/orderbook`, run `docker compose kill matching-engine-service` and
  send an order from the website. The order is accepted and the book is `live`
  again in about 10 seconds. Before the fix both stayed down until the engine was
  started again. `docker compose start matching-engine-service` brings it back.
- **46**: from another computer of the same network open
  `http://<address of this computer>:3002/trades/reconciliation` and
  `http://<address of this computer>:3001/metrics`. Before the fix both answered,
  now the first does not connect and the second is 404.
- **47**: open more than 200 WebSockets to
  `ws://localhost:3001/socket.io/?EIO=4&transport=websocket`. Before the fix all of
  them were accepted, now the next ones get 429.
- **53**: run `docker compose exec redis redis-cli ping` and
  `docker compose exec settlement-service id -un`. Before the fix they printed `PONG`
  and `root`, now `NOAUTH Authentication required` and `node`.
- **56**: run `docker compose pause exchange-db`, send an order from the website, wait for
  the answer and run `docker compose unpause exchange-db`. Tested with 80 orders a second and
  a database frozen for 12 seconds: before the fix 485 orders got 504, and all of them
  were saved later. Now they get 503, and none of these is saved.
- **58**: run `docker compose pause redis`, send an order from the website, wait for the
  answer and run `docker compose unpause redis`. Before the fix the answer was 504 after
  8 seconds and "My orders" showed the order later. Now it is 503 after a second, and the
  order is not saved.
- **62**: run `docker compose pause exchange-db` and open `/orderbook`. Before the fix the
  book did not appear. Then run `docker compose unpause exchange-db`: the trades appear
  without a reload.
- **63**: run `docker compose exec frontend nc -z -w 2 exchange-db 5432; echo $?`. Before
  the fix it printed 0 (connected), now 1. `gateway 3003` instead of `exchange-db 5432`
  still gives 0.
- **66**: run `curl -i localhost:3000/api/wallet` and `curl -i localhost:3001/wallet`. Before
  the fix there was no `Cache-Control` in the answers.
- **67**: run
  `docker compose exec -e PGPASSWORD=exchange exchange-db psql -h exchange-db -U exchange -c 'select 1'`.
  Before the fix it let you in, now: `password authentication failed`.
- **55**: run `docker compose stop settlement-service` and make a trade. Open Redis with
  `docker compose exec redis sh -c 'REDISCLI_AUTH=$(cat /keys/redis/redis-password) redis-cli'`,
  type `config set maxmemory 1` and start settlement again. The trade is settled, before
  the fix it waited. `config set maxmemory 256mb` brings the limit back.

## Chaos test

The normal limits (orders per second, waiting orders, new accounts) would stop the test,
so it needs its own compose file:

```bash
docker compose -f docker-compose.yml -f docker-compose.chaos.yml up --build -d
node scripts/chaos-test.mjs
```

The sellers first get the instrument of the test. Then 8 clients send orders to
both engines for 35 seconds. At second 5 the script
kills the owner with `docker compose kill`, at second 25 it starts it again. Then
it compares the answers with the database, the wallets and the order book.

**Before** (first commit): there was no failover. After a restart the book was
empty while the orders were still open in the database, so a new order couldn't
find its match.

**After**, the result of the test:

```
killed the owner: matching-engine-service
started matching-engine-service again
sent 2510 orders, answers: {"0":757,"201":1472,"503":281} (0 = no answer)
orders in db 1472, trades 1296
first order accepted after the kill: 8.0 s later
ok   the rate limit did not get in the way
ok   orders were accepted both before and after the kill
ok   no accepted order is lost
ok   no order is stored twice
ok   refused orders are not stored
ok   what an order lost equals the sum of its trades (nothing filled twice)
ok   every trade is settled exactly once
ok   trades are in the queue in the order they were made, with no gaps
ok   wallets match the trades
ok   reconciliation: money adds up
ok   the book equals the open orders in the db
ok   the book is not crossed (no missed match)

PASSED
```

Orders with 503 or no answer were sent while an engine was down. 1472 were
accepted and 1472 are in the database.

These failures were also checked, and the system works after each of them:

- the engine and settlement were killed with 2,000 trades in the queue;
- Redis lost all its data with 9 trades in the queue, and one message was broken: the
  engines sent these trades again, and each was settled once;
- under load, one after another: Redis was frozen for 7 seconds, then killed,
  settlement was killed, an engine was stopped normally, PostgreSQL was killed.

No accepted order was lost or saved twice, every trade was settled once, and
reconciliation answered `ok`.

## Not done and possible improvements

- nginx is a single entrance. If it crashes, Docker starts it again, but nothing
  works in between. A real system would run two of them.
- Prices and quantities are JavaScript numbers with limits. A decimal library
  would be safer.
- Only one settlement instance.
- Big books are slower: about 10 ms for an order with 2,000 orders in the book, about
  33 ms with 50,000. The price levels are counted from all orders again for every update.
- All instruments usually belong to one engine, the second one is a reserve. Sharing them
  between the engines would raise the limit from "Under load".
- Not ready for the open internet: the status page needs no login, and there is no https.
- There is no `Strict-Transport-Security` header: the local setup is plain http. Add
  it together with https.
- Somebody can keep a user from logging in with 30 wrong passwords an hour from
  several addresses. A second factor would fix it.
- One address can still ask for its 300 books in the same second. With 3,000 price levels
  orders then wait up to 1.5 s, once in 10 seconds.
- Reconciliation reads the whole history. While somebody has the status page open it runs
  every 30 seconds, so with millions of trades it should check only the new part.
- A broken network between the two engines was not tested.
