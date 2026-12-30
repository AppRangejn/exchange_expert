import { Column, Entity, PrimaryColumn } from 'typeorm';

// who has got the starting funds; one row for a user, so nobody gets them twice
@Entity('starting_funds')
export class StartingFunds {
  @PrimaryColumn()
  userId: string;

  // the ledger entries of this gift have it instead of a trade id
  @Column('uuid')
  id: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  givenAt: Date;
}
