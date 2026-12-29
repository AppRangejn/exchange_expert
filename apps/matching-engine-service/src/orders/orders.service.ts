import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { Order } from '../database/entities/order.entity';
import { OrderBookService } from '../order-book/order-book.service';
import { SubmitOrderDto } from './dto/submit-order.dto';
import { matchOrder, sortByPriceTimePriority } from '../order-book/matcher';
import type { MatchResult } from '../order-book/order-book.types';
import { InstrumentOwnershipService } from '../locks/instrument-ownership.service';
import { BookFeedService } from '../live-book/book-feed.service';
import { PublicTrade } from '../order-book/order-book.types';
import { currentTraceId } from '../logging/trace';
import { count } from '../monitoring/metrics';
import { positiveInt } from '../env';

// Postgres takes at most 65 535 values in one statement, and one large order
// can make more trades than that allows
const INSERT_BATCH = 1000;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  // waiting orders of one user; they all stay in memory and are copied and
  // sorted on every new order, so there must be a limit
  private readonly maxOpenOrders = positiveInt('MAX_OPEN_ORDERS', 100);

  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly orderBook: OrderBookService,
    private readonly feed: BookFeedService,
    private readonly ownership: InstrumentOwnershipService,
  ) {}

  // one queue per instrument, tasks run one by one
  private readonly queues = new Map<string, Promise<unknown>>();

  // requests take their place in an instrument queue one after another
  private intake: Promise<unknown> = Promise.resolve();

  // newest order time per instrument, to keep arrival order strict
  private readonly lastTimes = new Map<string, number>();

  private runExclusive<T>(instrument: string, task: () => Promise<T>): Promise<T> {
    // last task in line (or nothing if queue is empty)
    const last = this.queues.get(instrument) ?? Promise.resolve();

    // our task starts after the last one
    const result = last.then(task);

    // next task waits for us, even if we fail
    this.queues.set(instrument, result.catch(() => undefined));

    return result;
  }

  // Puts the task into its instrument queue in the order the requests came.
  // A cancel has to read the db to learn the instrument: later requests wait
  // for that read (not for the work itself), so they cannot overtake it
  private enqueue<T>(
    findInstrument: () => Promise<string> | string,
    task: (instrument: string) => Promise<T>,
  ): Promise<T> {
    const placed = this.intake.then(async () => {
      const instrument = await findInstrument();
      // wrapped, so the intake does not wait until the task is done
      return { done: this.runExclusive(instrument, () => task(instrument)) };
    });
    // a failed lookup must not stop the others
    this.intake = placed.catch(() => undefined);
    return placed.then(({ done }) => done);
  }

  submitOrder(dto: SubmitOrderDto, ownerId: string): Promise<PublicTrade[]> {
    return this.enqueue(
      () => dto.instrument,
      async () => {
        await this.claim(dto.instrument);
        return this.processOrder(dto, ownerId);
      },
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
    return this.enqueue(findInstrument, async (instrument) => {
      await this.claim(instrument);
      return this.processCancel(instrument, orderId, ownerId);
    });
  }

  // every waiting order, so that each one can be cancelled, and the last 100
  // finished ones
  async listOwn(ownerId: string): Promise<Order[]> {
    const [waiting, finished] = await Promise.all([
      this.orders.find({ where: { ownerId, status: In(['open', 'partially_filled']) } }),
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
    return this.runExclusive(instrument, async () => {
      await this.claim(instrument);
      return this.orderBook.depth(instrument);
    });
  }

  // makes sure this instance owns the instrument, loading the book on takeover
  private claim(instrument: string): Promise<void> {
    return this.ownership.claim(instrument, (epoch) => this.restoreBook(instrument, epoch));
  }

  private async restoreBook(instrument: string, epoch: number): Promise<void> {
    const open = await this.orders.find({
      where: { instrument, status: In(['open', 'partially_filled']) },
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
    this.publishBook(instrument);
    // not Math.max(...times): every order would be a separate argument, and
    // JavaScript fails with about 110 000 of them
    const newest = open.reduce((latest, o) => Math.max(latest, o.createdAt.getTime()), 0);
    this.lastTimes.set(instrument, newest);
  }

  private publishBook(instrument: string): void {
    this.feed.publish(instrument, this.orderBook.depth(instrument));
  }

  // two orders in the same millisecond would have no order after a restore
  private nextTime(instrument: string): Date {
    const time = Math.max(Date.now(), (this.lastTimes.get(instrument) ?? 0) + 1);
    this.lastTimes.set(instrument, time);
    return new Date(time);
  }

  private async processOrder(dto: SubmitOrderDto, ownerId: string): Promise<PublicTrade[]> {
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
    };

    // match against the current book
    const book = this.orderBook.snapshot(dto.instrument);
    const result = matchOrder(book, incoming);

    // only an order which would have to wait counts: at the limit a user can
    // still trade with the orders of others
    if (result.restingOrder) await this.checkOpenOrders(ownerId);

    // save the new order, every order it matched and the trades in one
    // transaction, which fails if another instance has taken the instrument
    await this.ownership.write(dto.instrument, async (orders, trades) => {
      await orders.save(
        orders.create([
          {
            ...incoming,
            remainingQuantity: result.restingOrder ? result.restingOrder.remainingQuantity : '0',
            status: result.restingOrder ? result.restingOrder.status : 'filled',
          },
          ...result.updatedResting,
        ]),
      );
      // insert (not save): a repeated trade id must fail, not overwrite
      // in parts, but in the same transaction: all of them or none
      const traceId = currentTraceId();
      const rows = result.trades.map((trade) => ({ ...trade, traceId }));
      for (let from = 0; from < rows.length; from += INSERT_BATCH) {
        await trades.insert(rows.slice(from, from + INSERT_BATCH));
      }
    });

    // update the book
    this.orderBook.replace(dto.instrument, {
      bids: result.updatedBids,
      asks: result.updatedAsks,
    });
    this.publishBook(dto.instrument);

    // only after the transaction succeeded
    this.recordAccepted(incoming, result.trades);

    // the saved trades are sent to the queue by TradePublisherService
    // neither the client nor the public feed learns who traded
    const trades = result.trades.map(({ id, instrument, price, quantity, executedAt }) => ({
      id,
      instrument,
      price,
      quantity,
      executedAt,
    }));
    if (trades.length > 0) {
      this.feed.publishTrades(dto.instrument, trades);
    }
    return trades;
  }

  // queues are per instrument, so orders sent for several instruments at the
  // same moment can pass the limit by a few; that does no harm
  private async checkOpenOrders(ownerId: string): Promise<void> {
    const open = await this.orders.count({
      where: { ownerId, status: In(['open', 'partially_filled']) },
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
      this.publishBook(order.instrument);
    }
  }
}
