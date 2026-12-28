import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MonitoringController } from '../monitoring/monitoring.controller';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { WalletsController } from '../wallets/wallets.controller';
import { Wallet } from './entities/wallet.entity';
import { TradeConsumerService } from './trade-consumer.service';
import { TradesService } from './trades.service';

// trades arrive only through the queue: an open HTTP "settle" endpoint would
// let anybody move money
@Module({
  imports: [TypeOrmModule.forFeature([Wallet]), ReconciliationModule],
  controllers: [MonitoringController, WalletsController],
  providers: [TradesService, TradeConsumerService],
})
export class TradesModule {}
