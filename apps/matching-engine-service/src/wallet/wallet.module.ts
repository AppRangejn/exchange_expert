import { Module } from '@nestjs/common';
import { BookFeedService } from '../live-book/book-feed.service';
import { WalletTicketService } from './wallet-ticket.service';
import { WalletController } from './wallet.controller';
import { WalletGateway } from './wallet.gateway';
import { WalletService } from './wallet.service';

@Module({
  controllers: [WalletController],
  // its own feed instance: its own Redis connections
  providers: [WalletService, WalletGateway, WalletTicketService, BookFeedService],
})
export class WalletModule {}
