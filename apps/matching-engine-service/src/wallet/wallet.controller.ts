import { Controller, Get, HttpCode, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Funds, FundsService } from '../orders/funds.service';
import { ReadRateLimitGuard } from '../orders/read-rate-limit.guard';
import { WalletTicketService } from './wallet-ticket.service';

interface AuthenticatedRequest {
  user: { userId: string };
}

// the user id comes only from the token, so nobody can ask for another wallet
@ApiTags('wallet')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'No token or it has expired' })
@ApiResponse({ status: 429, description: 'Too many reads' })
@Controller('wallet')
@UseGuards(JwtAuthGuard, ReadRateLimitGuard)
export class WalletController {
  constructor(
    private readonly funds: FundsService,
    private readonly tickets: WalletTicketService,
  ) {}

  @ApiOperation({ summary: 'My money and instruments' })
  @ApiResponse({ status: 200, description: 'List of asset, balance, available and reserved. "$CASH" is money' })
  @ApiResponse({ status: 503, description: 'The wallet cannot be read now' })
  @Get()
  balances(@Request() req: AuthenticatedRequest): Promise<Funds[]> {
    return this.funds.list(req.user.userId);
  }

  @ApiOperation({ summary: 'One-time ticket for "watch-wallet" over socket.io' })
  @ApiResponse({ status: 200, description: 'ticket, valid for 30 seconds' })
  @Post('ticket')
  @HttpCode(200)
  async ticket(@Request() req: AuthenticatedRequest) {
    return { ticket: await this.tickets.issue(req.user.userId) };
  }
}
