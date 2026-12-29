import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, Unique } from 'typeorm';
import { User } from './user.entity';

// one login on one device; its id is inside both tokens
@Entity('sessions')
@Unique('UQ_sessions_refresh_token', ['refreshTokenHash'])
export class Session {
  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'PK_sessions' })
  id: string;

  @Index('IDX_sessions_user')
  @Column('uuid')
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId', foreignKeyConstraintName: 'FK_sessions_user' })
  user?: User;

  // of the only refresh token which still works
  @Column()
  refreshTokenHash: string;

  @Column('timestamptz')
  createdAt: Date;

  // moves forward with every new refresh token
  @Column('timestamptz')
  expiresAt: Date;
}
