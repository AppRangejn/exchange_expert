import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Wallet } from '../database/entities/wallet.entity';
import { StartingFundsService } from './starting-funds.service';
import { WalletsController } from './wallets.controller';

// balances for the engine, protected by the internal secret, and the starting funds
@Module({
  imports: [TypeOrmModule.forFeature([Wallet])],
  controllers: [WalletsController],
  providers: [StartingFundsService],
  exports: [StartingFundsService], // trades need them before the first settlement
})
export class WalletsModule {}
