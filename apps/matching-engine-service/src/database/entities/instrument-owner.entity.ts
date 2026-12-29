import { Column, Entity, PrimaryColumn } from 'typeorm';

// epoch grows every time the instrument gets a new owner (fencing token)
@Entity('instrument_owners')
export class InstrumentOwner {
  @PrimaryColumn()
  instrument: string;

  @Column({ type: 'int' })
  epoch: number;

  // number of the newest trade, the next one gets this + 1
  @Column({ type: 'int', default: 0 })
  lastTrade: number;
}
