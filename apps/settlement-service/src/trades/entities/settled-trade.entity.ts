import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

// a trade id can be here only once: this is what prevents paying twice
@Entity('settled_trades')
export class SettledTrade {
  @PrimaryColumn('uuid')
  tradeId: string;

  @Column()
  instrument: string;

  @Column()
  buyerId: string;

  @Column()
  sellerId: string;

  @Column('numeric', { precision: 18, scale: 2 })
  price: string;

  @Column('numeric', { precision: 18, scale: 8 })
  quantity: string;

  @Index()
  @Column({ type: 'timestamptz' })
  executedAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  settledAt: Date;
}
