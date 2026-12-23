import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { Order } from './entities/order.entity';
import { OrderBookService } from './order-book.service';
import { SubmitOrderDto } from './dto/submit-order.dto';
import { matchOrder, sortByPriceTimePriority } from './matcher';
import { InstrumentOwnershipService } from '../locks/instrument-ownership.service';
import { BookFeedService } from './book-feed.service';
import { PublicTrade } from './order-book.types';
import { currentTraceId } from '../logging/trace';
import { count } from '../monitoring/metrics';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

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
        throw new NotFoundException('Order not found');
      }
      return order.instrument;
    };
    return this.enqueue(findInstrument, async (instrument) => {
      await this.claim(instrument);
      return this.processCancel(instrument, orderId, ownerId);
    });
  }

  async listOwn(ownerId: string): Promise<Order[]> {
    // newest first, and never an unlimited list
    return this.orders.find({ where: { ownerId }, order: { createdAt: 'DESC' }, take: 100 });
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
      epoch * 1_000_000,
    );
    // connected clients see the jump in numbers and ask for a fresh snapshot
    this.publishBook(instrument);
    this.lastTimes.set(instrument, Math.max(0, ...open.map((o) => o.createdAt.getTime())));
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
      if (result.trades.length > 0) {
        const traceId = currentTraceId();
        await trades.insert(result.trades.map((trade) => ({ ...trade, traceId })));
      }
    });

    // update the book
    this.orderBook.replace(dto.instrument, {
      bids: result.updatedBids,
      asks: result.updatedAsks,
    });
    this.publishBook(dto.instrument);

    // counted and logged only after the transaction succeeded
    count('orders_accepted_total');
    result.trades.forEach(() => count('trades_total'));
    this.logger.log({
      message: 'order accepted',
      orderId: incoming.id,
      instrument: incoming.instrument,
      side: incoming.side,
    });
    for (const trade of result.trades) {
      this.logger.log({
        message: 'trade matched',
        tradeId: trade.id,
        buyOrderId: trade.buyOrderId,
        sellOrderId: trade.sellOrderId,
        price: trade.price,
        quantity: trade.quantity,
      });
    }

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

  private async processCancel(instrument: string, orderId: string, ownerId: string): Promise<void> {
    // read the order again inside the queue: it could change while we waited
    const order = await this.orders.findOne({ where: { id: orderId, ownerId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (order.status === 'filled' || order.status === 'cancelled') {
      throw new ConflictException(`Order is already ${order.status}`);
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
