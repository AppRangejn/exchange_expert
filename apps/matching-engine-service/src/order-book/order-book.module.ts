import { Module } from '@nestjs/common';
import { OrderBookService } from './order-book.service';

// the books in memory. Import this module instead of listing the service again:
// a second one would be an empty book
@Module({
  providers: [OrderBookService],
  exports: [OrderBookService],
})
export class OrderBookModule {}
