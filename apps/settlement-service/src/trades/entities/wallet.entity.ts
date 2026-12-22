import { Column, Entity, PrimaryColumn } from 'typeorm';

// "$" cannot appear in an instrument name, so it never clashes with one
export const CASH = '$CASH';

// how much of one asset (money or an instrument) a user has
@Entity('wallets')
export class Wallet {
  @PrimaryColumn()
  userId: string;

  @PrimaryColumn()
  asset: string;

  @Column('numeric', { precision: 38, scale: 10, default: 0 })
  balance: string;
}
