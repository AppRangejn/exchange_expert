import { Column, Entity, Index, PrimaryColumn, Unique } from 'typeorm';
import { Trade } from '../../order-book/order-book.types';

// one row per deal; written together with the orders it changed
@Entity('trades')
// two trades can never get one number; also finds the recent trades
@Unique('UQ_trades_instrument_seq', ['instrument', 'seq'])
// trades of a user which are not in the wallets yet, for the check of funds
@Index('IDX_trades_unsettled_buyer', ['buyerId'], { where: 'not settled' })
@Index('IDX_trades_unsettled_seller', ['sellerId'], { where: 'not settled' })
export class TradeRecord implements Trade {
  // made by the matcher, settlement uses it to never pay twice
  @PrimaryColumn('uuid')
  id: string;

  @Column()
  instrument: string;

  // 1, 2, 3... in the order the trades of this instrument were made
  @Column({ type: 'int' })
  seq: number;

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

  // settlement has moved the money; set a bit later by SettledMarkerService
  @Column({ default: false })
  settled?: boolean;
}
