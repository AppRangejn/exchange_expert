import { Module } from '@nestjs/common';
import { BookFeedService } from './book-feed.service';

// passes book changes and trades between the engines. Separate from
// LiveBookModule: orders publish here, and LiveBookModule needs orders
@Module({
  providers: [BookFeedService],
  exports: [BookFeedService],
})
export class BookFeedModule {}
