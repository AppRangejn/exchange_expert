import { Module } from '@nestjs/common';
import { InstrumentOwnershipService } from './instrument-ownership.service';
import { RedisLockService } from './redis-lock.service';

// only one engine works with an instrument. Import this module instead of
// listing the services again: a second ownership service would know nothing
// about the instruments of the first one
@Module({
  providers: [RedisLockService, InstrumentOwnershipService],
  exports: [InstrumentOwnershipService], // the lock itself stays inside
})
export class LocksModule {}
