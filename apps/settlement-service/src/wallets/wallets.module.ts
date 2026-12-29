import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Wallet } from '../database/entities/wallet.entity';
import { WalletsController } from './wallets.controller';

// balances for the engine, protected by the internal secret
@Module({
  imports: [TypeOrmModule.forFeature([Wallet])],
  controllers: [WalletsController],
})
export class WalletsModule {}
