import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WalletsController } from '../wallets/wallets.controller';
import { Wallet } from './entities/wallet.entity';
import { MonitoringController } from '../monitoring/monitoring.controller';
import { TradeConsumerService } from './trade-consumer.service';
import { TradesController } from './trades.controller';
import { TradesService } from './trades.service';

@Module({
  imports: [TypeOrmModule.forFeature([Wallet])],
  controllers: [TradesController, MonitoringController, WalletsController],
  providers: [TradesService, TradeConsumerService],
})
export class TradesModule {}
