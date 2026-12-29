import { Module } from '@nestjs/common';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { TradesModule } from '../trades/trades.module';
import { MonitoringController } from './monitoring.controller';

// /status and /metrics
@Module({
  imports: [TradesModule, ReconciliationModule],
  controllers: [MonitoringController],
})
export class MonitoringModule {}
