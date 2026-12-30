import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Wallet } from '../database/entities/wallet.entity';
import { InternalSecretGuard } from './internal-secret.guard';
import { StartingFundsService } from './starting-funds.service';

// internal: the engine checks who the user is and asks for their wallet only
@ApiExcludeController()
@Controller('wallets')
@UseGuards(InternalSecretGuard)
export class WalletsController {
  constructor(
    @InjectRepository(Wallet) private readonly wallets: Repository<Wallet>,
    private readonly startingFunds: StartingFundsService,
  ) {}

  // the primary key starts with userId, so this lookup uses an index
  @Get(':userId')
  async balances(@Param('userId', ParseUUIDPipe) userId: string) {
    await this.startingFunds.giveOnce(userId);
    const rows = await this.wallets.find({ where: { userId }, order: { asset: 'ASC' } });
    return rows.map(({ asset, balance }) => ({ asset, balance }));
  }
}
