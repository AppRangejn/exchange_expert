import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { EntityManager, LessThan, MoreThan, Repository } from 'typeorm';
import { Session } from '../database/entities/session.entity';

// a refresh token, and with it a session which nobody uses, lives this long
export const SESSION_SECONDS = 7 * 24 * 60 * 60;
// The same token twice in a moment is two tabs or a repeated request. Later it
// means that somebody has a copy
const REUSE_ALLOWED_SECONDS = 10;
const CLEAN_EVERY_MS = 60 * 60 * 1000;
const SESSIONS_PER_USER = 20;

// not bcrypt: it reads only the first 72 bytes, which are the same in every
// token of one user, so an old token would pass. A token is long and random
// enough for a fast hash
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const secondsFromNow = (seconds: number) => new Date(Date.now() + seconds * 1000);

/** Who is logged in and where: one row for every login. */
@Injectable()
export class SessionsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SessionsService.name);
  private timer?: NodeJS.Timeout;
  private cleaning: Promise<void> = Promise.resolve();

  constructor(@InjectRepository(Session) private readonly sessions: Repository<Session>) {}

  // "db" is given when the session must be saved together with something else
  async open(
    id: string,
    userId: string,
    refreshToken: string,
    db: EntityManager = this.sessions.manager,
  ): Promise<void> {
    await db.insert(Session, {
      id,
      userId,
      refreshTokenHash: hashToken(refreshToken),
      createdAt: new Date(),
      expiresAt: secondsFromNow(SESSION_SECONDS),
    });
  }

  // asked on every request with a token, so a logout works at once
  async isActive(id: string | undefined, userId: string): Promise<boolean> {
    // an old token has no session id. TypeORM throws when a condition is undefined,
    // and the user would get 500 instead of 401
    if (!id) return false;
    return this.sessions.exists({ where: { id, userId, expiresAt: MoreThan(new Date()) } });
  }

  find(userId: string, refreshToken: string): Promise<Session | null> {
    return this.sessions.findOne({ where: { userId, refreshTokenHash: hashToken(refreshToken) } });
  }

  // compare and replace in one statement: of two parallel calls only one wins
  async renew(id: string, oldToken: string, newToken: string): Promise<boolean> {
    const result = await this.sessions.update(
      { id, refreshTokenHash: hashToken(oldToken) },
      { refreshTokenHash: hashToken(newToken), expiresAt: secondsFromNow(SESSION_SECONDS) },
    );
    return result.affected === 1;
  }

  // A used refresh token came again: the thief or the owner has a copy, and we
  // cannot know who. Both lose the session, the owner can log in again
  async closeStolen(id: string, userId: string): Promise<void> {
    // every renewal moves expiresAt, so it also shows when the last one was
    const renewedLongAgo = LessThan(secondsFromNow(SESSION_SECONDS - REUSE_ALLOWED_SECONDS));
    const { affected } = await this.sessions.delete({ id, userId, expiresAt: renewedLongAgo });
    if (affected) this.logger.warn(`Used refresh token again, session ${id} is closed`);
  }

  async close(id: string, userId: string): Promise<void> {
    await this.sessions.delete({ id, userId });
  }

  onApplicationBootstrap() {
    const clean = () => {
      this.cleaning = this.removeOld().catch((err: Error) =>
        this.logger.warn(`Cannot remove old sessions: ${err.message}`),
      );
    };
    clean();
    this.timer = setInterval(clean, CLEAN_EVERY_MS);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.cleaning;
  }

  // in the background, so a login stays fast. Safe on several engines at once
  async removeOld(): Promise<void> {
    await this.sessions.query(
      `delete from sessions where "expiresAt" < now() or id in (
         select id from (
           select id, row_number() over (partition by "userId" order by "expiresAt" desc) as place
           from sessions
         ) s where place > $1
       )`,
      [SESSIONS_PER_USER],
    );
  }
}
