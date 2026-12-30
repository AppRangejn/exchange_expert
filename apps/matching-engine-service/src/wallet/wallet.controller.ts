import { Controller, Get, HttpCode, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ReadRateLimitGuard } from '../orders/read-rate-limit.guard';
import { WalletTicketService } from './wallet-ticket.service';
import { Balance, WalletService } from './wallet.service';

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
    private readonly wallet: WalletService,
    private readonly tickets: WalletTicketService,
  ) {}

  @ApiOperation({ summary: 'My money and instruments' })
  @ApiResponse({ status: 200, description: 'List of asset and balance, "$CASH" is money' })
  @ApiResponse({ status: 503, description: 'Settlement is not reachable' })
  @Get()
  balances(@Request() req: AuthenticatedRequest): Promise<Balance[]> {
    return this.wallet.balances(req.user.userId);
  }

  @ApiOperation({ summary: 'One-time ticket for "watch-wallet" over socket.io' })
  @ApiResponse({ status: 200, description: 'ticket, valid for 30 seconds' })
  @Post('ticket')
  @HttpCode(200)
  async ticket(@Request() req: AuthenticatedRequest) {
    return { ticket: await this.tickets.issue(req.user.userId) };
  }
}
