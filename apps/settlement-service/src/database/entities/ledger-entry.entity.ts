import { Column, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';

// the history: every change of every wallet, rows are never edited
@Entity('ledger_entries')
@Unique(['tradeId', 'userId', 'asset'])
export class LedgerEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // or the id of the starting funds
  @Column('uuid')
  tradeId: string;

  @Index()
  @Column()
  userId: string;

  @Column()
  asset: string;

  @Column('numeric', { precision: 38, scale: 10 })
  amount: string; // negative: left the wallet
}
