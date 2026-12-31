import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, QueryFailedError, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { OPEN_STATUSES, Order } from '../database/entities/order.entity';
import { OrderBookService } from '../order-book/order-book.service';
import { SubmitOrderDto } from './dto/submit-order.dto';
import { InstrumentQueue } from './instrument-queue';
import { matchOrder, sortByPriceTimePriority } from '../order-book/matcher';
import type { MatchResult } from '../order-book/order-book.types';
import { InstrumentOwnershipService } from '../locks/instrument-ownership.service';
import { BookAnnouncer } from '../live-book/book-announcer';
import { BookFeedService } from '../live-book/book-feed.service';
import { PublicTrade } from '../order-book/order-book.types';
import { currentTraceId } from '../logging/trace-context';
import { count } from '../monitoring/metrics';
import { positiveInt } from '../config/env';
import { FundsService } from './funds.service';

// Postgres takes at most 65 535 values in one statement, and one large order
// can make more trades than that allows
const INSERT_BATCH = 1000;

// What an order traded at once, when it came. The orders it met were older;
// a younger one came later, while this order was waiting in the book
const FIRST_TRADES = `
  select t.id, t.instrument, t.seq, t.price, t.quantity, t."executedAt"
  from trades t
  join orders other
    on other.id::text = case when t."buyOrderId" = $1 then t."sellOrderId" else t."buyOrderId" end
  where ((t."buyerId" = $2 and t."buyOrderId" = $1) or (t."sellerId" = $2 and t."sellOrderId" = $1))
    and other."createdAt" < $3
  order by t.seq`;

// Three lists of the same length become rows: id, what is left, status
const SAVE_MATCHED = `
  update orders o
  set "remainingQuantity" = met.remaining, status = met.status
  from unnest($1::uuid[], $2::numeric[], $3::varchar[]) as met(id, remaining, status)
  where o.id = met.id`;

@Injectable()
export class OrdersService implements OnModuleDestroy {
  private readonly logger = new Logger(OrdersService.name);

  // waiting orders of one user; they all stay in memory, and every new order
  // looks through them, so there must be a limit
  private readonly maxOpenOrders = positiveInt('MAX_OPEN_ORDERS', 100);

  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly orderBook: OrderBookService,
    private readonly feed: BookFeedService,
    private readonly ownership: InstrumentOwnershipService,
    private readonly funds: FundsService,
  ) {}

  private readonly queue = new InstrumentQueue();
  private readonly announcer = new BookAnnouncer((instrument) =>
    this.feed.publish(instrument, this.orderBook.depth(instrument)),
  );

  // newest order time per instrument, to keep arrival order strict
  private readonly lastTimes = new Map<string, number>();

  submitOrder(dto: SubmitOrderDto, ownerId: string): Promise<PublicTrade[]> {
    return this.funds.withStartingFunds(ownerId, () =>
      this.queue.enqueue(
        () => dto.instrument,
        async () => {
          await this.claim(dto.instrument);
          return this.processOrder(dto, ownerId);
        },
      ),
    );
  }

  cancelOrder(orderId: string, ownerId: string): Promise<void> {
    // the order's instrument tells us which queue to use
    // (we do not trust an instrument sent by the client)
    const findInstrument = async () => {
      const order = await this.orders.findOne({ where: { id: orderId, ownerId } });
      if (!order) {
        throw new NotFoundException('Заявку не знайдено');
      }
      return order.instrument;
    };
    return this.queue.enqueue(findInstrument, async (instrument) => {
      await this.claim(instrument);
      return this.processCancel(instrument, orderId, ownerId);
    });
  }

  // every waiting order, so that each one can be cancelled, and the last 100
  // finished ones
  async listOwn(ownerId: string): Promise<Order[]> {
    const [waiting, finished] = await Promise.all([
      this.orders.find({ where: { ownerId, status: In(OPEN_STATUSES) } }),
      this.orders.find({
        where: { ownerId, status: In(['filled', 'cancelled']) },
        order: { createdAt: 'DESC' },
        take: 100,
      }),
    ]);
    // newest first
    return [...waiting, ...finished].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getDepth(instrument: string) {
    // Reading must not create anything. Anybody can ask for a book, and owning
    // an instrument costs a Redis key, a timer and a db row. A name with no
    // orders has an empty book, the first order will claim it
    if (!(await this.orders.exists({ where: { instrument } }))) {
      return { seq: 0, bids: [], asks: [] };
    }
    return this.queue.runExclusive(instrument, async () => {
      await this.claim(instrument);
      this.announcer.flush(instrument); // the watchers must not be behind this answer
      return this.orderBook.depth(instrument);
    });
  }

  onModuleDestroy() {
    this.announcer.stop();
  }

  // makes sure this instance owns the instrument, loading the book on takeover
  private claim(instrument: string): Promise<void> {
    return this.ownership.claim(instrument, (epoch) => this.restoreBook(instrument, epoch));
  }

  private async restoreBook(instrument: string, epoch: number): Promise<void> {
    const open = await this.orders.find({
      where: { instrument, status: In(OPEN_STATUSES) },
    });
    this.orderBook.restore(
      instrument,
      {
        bids: sortByPriceTimePriority(open.filter((o) => o.side === 'buy'), 'buy'),
        asks: sortByPriceTimePriority(open.filter((o) => o.side === 'sell'), 'sell'),
      },
      // room for a billion changes of one owner; exact up to epoch 9 000 000
      epoch * 1_000_000_000,
    );
    // watchers get the difference from the last book they were sent
    this.announcer.changed(instrument);
    // not Math.max(...times): every order would be a separate argument, and
    // JavaScript fails with about 110 000 of them
    const newest = open.reduce((latest, o) => Math.max(latest, o.createdAt.getTime()), 0);
    this.lastTimes.set(instrument, newest);
  }

  // two orders in the same millisecond would have no order after a restore
  private nextTime(instrument: string): Date {
    const time = Math.max(Date.now(), (this.lastTimes.get(instrument) ?? 0) + 1);
    this.lastTimes.set(instrument, time);
    return new Date(time);
  }

  // The client did not get our answer and sends the same order again: nothing new
  // is placed, the answer is the same as the first time. null = a new order
  private async answerAgain(dto: SubmitOrderDto, ownerId: string): Promise<PublicTrade[] | null> {
    const { clientOrderId } = dto;
    if (!clientOrderId) return null;
    const order = await this.orders.findOne({ where: { ownerId, clientOrderId } });
    if (!order) return null;

    const same =
      order.instrument === dto.instrument &&
      order.side === dto.side &&
      Number(order.price) === dto.price &&
      Number(order.quantity) === dto.quantity;
    if (!same) throw this.idIsTaken();
    this.logger.log({ message: 'repeated order ignored', orderId: order.id });
    return this.orders.query(FIRST_TRADES, [order.id, ownerId, order.createdAt]);
  }

  private idIsTaken() {
    return new ConflictException('Цей clientOrderId уже має інша заявка');
  }

  private async processOrder(dto: SubmitOrderDto, ownerId: string): Promise<PublicTrade[]> {
    const firstAnswer = await this.answerAgain(dto, ownerId);
    if (firstAnswer) return firstAnswer;

    const incoming: Order = {
      id: randomUUID(),
      ownerId,
      instrument: dto.instrument,
      side: dto.side,
      price: dto.price.toFixed(2),
      quantity: dto.quantity.toFixed(8),
      remainingQuantity: dto.quantity.toFixed(8),
      status: 'open',
      createdAt: this.nextTime(dto.instrument),
      clientOrderId: dto.clientOrderId ?? null,
    };

    // match against the current book
    const book = this.orderBook.snapshot(dto.instrument);
    const result = matchOrder(book, incoming);
    // Both orders in the book would look like a missed trade: a buyer pays more
    // than a seller asks. Nothing is saved yet
    if (result.meetsOwnOrder) {
      throw new ConflictException('Ця заявка зустрінеться з вашою ж. Спершу скасуйте її');
    }

    // only an order which would have to wait counts: at the limit a user can
    // still trade with the orders of others
    if (result.restingOrder) await this.checkOpenOrders(ownerId);

    // save the new order, every order it matched and the trades in one
    // transaction, which fails if another instance has taken the instrument
    const saved = await this.ownership.write(dto.instrument, async (orders, trades, numberTrades, db) => {
      await this.funds.check(db, incoming);
      await orders.save(
        orders.create({
          ...incoming,
          remainingQuantity: result.restingOrder ? result.restingOrder.remainingQuantity : '0',
          status: result.restingOrder ? result.restingOrder.status : 'filled',
        }),
      ).catch((err: unknown) => {
        // the same id at the same moment for another instrument, which has its
        // own queue: answerAgain could not see that order yet
        const { constraint } = (err instanceof QueryFailedError ? err.driverError : {}) as {
          constraint?: string;
        };
        throw constraint === 'UQ_orders_client_order_id' ? this.idIsTaken() : err;
      });
      if (result.trades.length === 0) return [];
      await this.saveMatched(db, result.updatedResting);
      // the matcher made them in the right order, the numbers keep it
      const first = await numberTrades(result.trades.length);
      // insert (not save): a repeated trade id must fail, not overwrite
      // in parts, but in the same transaction: all of them or none
      const traceId = currentTraceId();
      const rows = result.trades.map((trade, i) => ({ ...trade, seq: first + i, traceId }));
      for (let from = 0; from < rows.length; from += INSERT_BATCH) {
        await trades.insert(rows.slice(from, from + INSERT_BATCH));
      }
      return rows;
    });

    // update the book
    this.orderBook.replace(dto.instrument, {
      bids: result.updatedBids,
      asks: result.updatedAsks,
    });
    this.announcer.changed(dto.instrument);

    // only after the transaction succeeded
    this.recordAccepted(incoming, result.trades);

    // the saved trades are sent to the queue by TradePublisherService
    // neither the client nor the public feed learns who traded
    const trades = saved.map(({ id, instrument, seq, price, quantity, executedAt }) => ({
      id,
      instrument,
      seq,
      price,
      quantity,
      executedAt,
    }));
    if (trades.length > 0) {
      this.feed.publishTrades(dto.instrument, trades);
    }
    return trades;
  }

  // All orders which were met, in one statement. save() of a list sends an update for
  // each of them at the same moment through one connection, and pg 9 will refuse that
  private async saveMatched(db: EntityManager, matched: Order[]): Promise<void> {
    const [, saved]: [unknown[], number] = await db.query(SAVE_MATCHED, [
      matched.map((order) => order.id),
      matched.map((order) => order.remainingQuantity),
      matched.map((order) => order.status),
    ]);
    // the book in memory has an order which the database does not: save nothing
    if (saved !== matched.length) {
      throw new Error(`${matched.length} orders were matched, but ${saved} are in the database`);
    }
  }

  // queues are per instrument, so orders sent for several instruments at the
  // same moment can pass the limit by a few; that does no harm
  private async checkOpenOrders(ownerId: string): Promise<void> {
    const open = await this.orders.count({
      where: { ownerId, status: In(OPEN_STATUSES) },
    });
    if (open >= this.maxOpenOrders) {
      throw new ConflictException('Забагато відкритих заявок: спершу скасуйте якусь');
    }
  }

  // counters for /metrics and the log lines of an accepted order
  private recordAccepted(order: Order, trades: MatchResult['trades']): void {
    count('orders_accepted_total');
    trades.forEach(() => count('trades_total'));
    this.logger.log({
      message: 'order accepted',
      orderId: order.id,
      instrument: order.instrument,
      side: order.side,
    });
    for (const trade of trades) {
      this.logger.log({
        message: 'trade matched',
        tradeId: trade.id,
        buyOrderId: trade.buyOrderId,
        sellOrderId: trade.sellOrderId,
        price: trade.price,
        quantity: trade.quantity,
      });
    }
  }

  private async processCancel(instrument: string, orderId: string, ownerId: string): Promise<void> {
    // read the order again inside the queue: it could change while we waited
    const order = await this.orders.findOne({ where: { id: orderId, ownerId } });
    if (!order) {
      throw new NotFoundException('Заявку не знайдено');
    }
    if (order.status === 'filled' || order.status === 'cancelled') {
      const state = order.status === 'filled' ? 'виконана' : 'скасована';
      throw new ConflictException(`Заявка вже ${state}`);
    }

    // the remainder is kept: quantity - remaining is what was really traded
    order.status = 'cancelled';
    await this.ownership.write(instrument, (orders) => orders.save(order));
    this.logger.log({ message: 'order cancelled', orderId, instrument });
    if (this.orderBook.removeOrder(order.instrument, orderId)) {
      this.announcer.changed(order.instrument);
    }
  }
}
