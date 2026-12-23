import {
  Controller,
  Get,
  HttpCode,
  Post,
  Request,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { WalletTicketService } from './wallet-ticket.service';

export interface Balance {
  asset: string; // "$CASH" is money
  balance: string;
}

interface AuthenticatedRequest {
  user: { userId: string };
}

// the user id comes only from the token, so nobody can ask for another wallet
@ApiTags('wallet')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'No token or it has expired' })
@Controller('wallet')
@UseGuards(JwtAuthGuard)
export class WalletController {
  constructor(private readonly tickets: WalletTicketService) {}

  @ApiOperation({ summary: 'My money and instruments' })
  @ApiResponse({ status: 200, description: 'List of asset and balance, "$CASH" is money' })
  @ApiResponse({ status: 503, description: 'Settlement is not reachable' })
  @Get()
  async balances(@Request() req: AuthenticatedRequest): Promise<Balance[]> {
    const url = process.env.SETTLEMENT_URL ?? 'http://localhost:3002';
    try {
      const res = await fetch(`${url}/wallets/${req.user.userId}`, {
        headers: { 'x-wallet-secret': process.env.WALLET_SECRET ?? '' },
        signal: AbortSignal.timeout(3000),
      });
      // every failure is 503: a 401 here would look like an expired login
      if (!res.ok) throw new Error(`settlement answered ${res.status}`);
      return (await res.json()) as Balance[];
    } catch {
      throw new ServiceUnavailableException('Гаманець зараз недоступний');
    }
  }

  @ApiOperation({ summary: 'One-time ticket for "watch-wallet" over socket.io' })
  @ApiResponse({ status: 200, description: 'ticket, valid for 30 seconds' })
  @Post('ticket')
  @HttpCode(200)
  async ticket(@Request() req: AuthenticatedRequest) {
    return { ticket: await this.tickets.issue(req.user.userId) };
  }
}
