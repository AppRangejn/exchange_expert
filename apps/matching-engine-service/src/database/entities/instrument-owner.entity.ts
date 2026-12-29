import { Column, Entity, PrimaryColumn } from 'typeorm';

// epoch grows every time the instrument gets a new owner (fencing token)
@Entity('instrument_owners')
export class InstrumentOwner {
  @PrimaryColumn()
  instrument: string;

  @Column({ type: 'int' })
  epoch: number;
}
