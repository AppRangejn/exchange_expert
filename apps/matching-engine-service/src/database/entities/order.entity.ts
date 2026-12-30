import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type OrderSide = 'buy' | 'sell';
export type OrderStatus = 'open' | 'partially_filled' | 'filled' | 'cancelled';
// the order still waits in the book
export const OPEN_STATUSES: OrderStatus[] = ['open', 'partially_filled'];

@Entity('orders')
// loading the book of an instrument, and checking that it exists
@Index(['instrument', 'status'])
// waiting orders of a user: the list and the count before a new one
@Index(['ownerId', 'status'])
// the newest finished orders of a user, read every few seconds by "my orders"
@Index(['ownerId', 'createdAt'])
// one id from a client = one order, also when two requests come at once
@Index('UQ_orders_client_order_id', ['ownerId', 'clientOrderId'], {
  unique: true,
  where: '"clientOrderId" is not null',
})
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  ownerId: string;

  @Column()
  instrument: string;

  @Column()
  side: OrderSide;

  @Column('numeric', { precision: 18, scale: 2 })
  price: string;

  @Column('numeric', { precision: 18, scale: 8 })
  quantity: string;

  @Column('numeric', { precision: 18, scale: 8 })
  remainingQuantity: string;

  @Column({ default: 'open' })
  status: OrderStatus;

  @Column({ type: 'timestamptz' })
  createdAt: Date;

  // made up by the client, to recognize an order which is sent again
  @Column({ type: 'varchar', length: 64, nullable: true })
  clientOrderId?: string | null;
}
