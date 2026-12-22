import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { Order } from './entities/order.entity';
import { OrderBookService } from './order-book.service';
import { SubmitOrderDto } from './dto/submit-order.dto';
import { matchOrder } from './matcher';
import { OrdersGateway } from './gateway/orders.gateway';
import { Trade } from './order-book.types';

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly orderBook: OrderBookService,
    private readonly gateway: OrdersGateway,
  ) {}

  // one queue per instrument, tasks run one by one
  private readonly queues = new Map<string, Promise<unknown>>();

  private runExclusive<T>(instrument: string, task: () => Promise<T>): Promise<T> {
    // last task in line (or nothing if queue is empty)
    const last = this.queues.get(instrument) ?? Promise.resolve();

    // our task starts after the last one
    const result = last.then(task);

    // next task waits for us, even if we fail
    this.queues.set(instrument, result.catch(() => undefined));

    return result;
  }

  submitOrder(dto: SubmitOrderDto, ownerId: string): Promise<Trade[]> {
    return this.runExclusive(dto.instrument, () => this.processOrder(dto, ownerId));
  }

  async cancelOrder(orderId: string, ownerId: string): Promise<void> {
    // find the order first: its instrument tells us which queue to use
    // (we do not trust an instrument sent by the client)
    const order = await this.orders.findOne({ where: { id: orderId, ownerId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    return this.runExclusive(order.instrument, () => this.processCancel(orderId, ownerId));
  }

  async listOwn(ownerId: string): Promise<Order[]> {
    return this.orders.find({ where: { ownerId } });
  }

  getDepth(instrument: string) {
    return this.orderBook.depth(instrument);
  }

  private async processOrder(dto: SubmitOrderDto, ownerId: string): Promise<Trade[]> {
    const incoming: Order = {
      id: randomUUID(),
      ownerId,
      instrument: dto.instrument,
      side: dto.side,
      price: dto.price.toFixed(2),
      quantity: dto.quantity.toFixed(8),
      remainingQuantity: dto.quantity.toFixed(8),
      status: 'open',
      createdAt: new Date(),
    };

    // match against the current book
    const book = this.orderBook.snapshot(dto.instrument);
    const result = matchOrder(book, incoming);

    // save the new order and every order it matched in one transaction
    // (save() with an array is all or nothing)
    await this.orders.save(
      this.orders.create([
        {
          ...incoming,
          remainingQuantity: result.restingOrder ? result.restingOrder.remainingQuantity : '0',
          status: result.restingOrder ? result.restingOrder.status : 'filled',
        },
        ...result.updatedResting,
      ]),
    );

    // update the book
    this.orderBook.replace(dto.instrument, {
      bids: result.updatedBids,
      asks: result.updatedAsks,
    });
    this.gateway.broadcastDepth(dto.instrument);

    // TODO: publish result.trades to settlement-service (Redis Streams / Kafka)
    return result.trades;
  }

  private async processCancel(orderId: string, ownerId: string): Promise<void> {
    // read the order again inside the queue: it could change while we waited
    const order = await this.orders.findOne({ where: { id: orderId, ownerId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (order.status === 'filled' || order.status === 'cancelled') {
      throw new ConflictException(`Order is already ${order.status}`);
    }

    order.status = 'cancelled';
    order.remainingQuantity = '0';
    await this.orders.save(order);
    if (this.orderBook.removeOrder(order.instrument, orderId)) {
      this.gateway.broadcastDepth(order.instrument);
    }
  }
}
