import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { Trade } from '../../order-book/order-book.types';

// one row per deal; written together with the orders it changed
@Entity('trades')
@Index(['instrument', 'executedAt']) // the list of recent trades
export class TradeRecord implements Trade {
  // made by the matcher, settlement uses it to never pay twice
  @PrimaryColumn('uuid')
  id: string;

  @Column()
  instrument: string;

  @Column()
  buyOrderId: string;

  @Column()
  sellOrderId: string;

  @Index()
  @Column()
  buyerId: string;

  @Index()
  @Column()
  sellerId: string;

  @Column('numeric', { precision: 18, scale: 2 })
  price: string;

  @Column('numeric', { precision: 18, scale: 8 })
  quantity: string;

  @Index()
  @Column({ type: 'timestamptz' })
  executedAt: Date;

  // id of the request which caused the trade, to follow it in the logs
  @Column({ type: 'varchar', nullable: true })
  traceId?: string | null;

  // empty until the trade is in the queue
  @Index()
  @Column({ type: 'timestamptz', nullable: true })
  publishedAt?: Date | null;
}
