import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrdersService } from './orders.service';
import { BookFeedService } from '../live-book/book-feed.service';
import { OrderRateLimitGuard } from './order-rate-limit.guard';
import { ReadRateLimitGuard } from './read-rate-limit.guard';
import { SubmitOrderDto } from './dto/submit-order.dto';
import { IncomingRequest, runOnOwner } from '../forwarding/owner-forwarder';
import { INSTRUMENT_PATTERN, instrumentRule } from '../order-book/instrument';

interface AuthenticatedRequest extends IncomingRequest {
  user: { userId: string; email: string };
}

@ApiTags('orders')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'No token or it has expired' })
@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  private readonly isListed = instrumentRule();

  constructor(
    private readonly orders: OrdersService,
    private readonly feed: BookFeedService,
  ) {}

  @ApiOperation({ summary: 'Submit a limit order' })
  @ApiResponse({ status: 201, description: 'Trades made by this order, empty if it just waits in the book' })
  @ApiResponse({ status: 400, description: 'Bad body or an instrument which is not listed' })
  @ApiResponse({ status: 429, description: 'Too many orders' })
  @ApiResponse({ status: 409, description: 'Not enough money or instrument, too many waiting orders, the order would meet an own one, or clientOrderId belongs to another order' })
  @ApiResponse({ status: 503, description: 'The server of this instrument is not reachable, try again' })
  @ApiResponse({ status: 504, description: 'No answer from that server, the result is unknown' })
  @Post()
  @UseGuards(OrderRateLimitGuard)
  async submit(@Body() dto: SubmitOrderDto, @Request() req: AuthenticatedRequest) {
    // Only new orders are checked. If an instrument leaves the list, its old
    // orders can still be seen and cancelled
    if (!this.isListed(dto.instrument)) throw new BadRequestException('Такого інструмента нема');
    const trades = await runOnOwner(req, () => this.orders.submitOrder(dto, req.user.userId));
    this.feed.walletChanged(req.user.userId); // the order reserves funds
    return trades;
  }

  @ApiOperation({ summary: 'My waiting orders and last 100 finished ones' })
  @ApiResponse({ status: 200, description: 'Newest first' })
  @ApiResponse({ status: 429, description: 'Too many reads' })
  @Get()
  @UseGuards(ReadRateLimitGuard)
  listOwn(@Request() req: AuthenticatedRequest) {
    return this.orders.listOwn(req.user.userId);
  }

  @ApiOperation({ summary: 'Order book of one instrument' })
  @ApiQuery({ name: 'instrument', example: 'ABC' })
  @ApiResponse({ status: 200, description: 'Price levels: bids and asks' })
  @ApiResponse({ status: 400, description: 'Bad instrument' })
  @ApiResponse({ status: 503, description: 'The server of this instrument is not reachable, try again' })
  @ApiResponse({ status: 504, description: 'No answer from that server, the result is unknown' })
  @ApiResponse({ status: 429, description: 'Too many reads' })
  @Get('book')
  @UseGuards(ReadRateLimitGuard)
  getDepth(@Query('instrument') instrument: string, @Request() req: AuthenticatedRequest) {
    if (!INSTRUMENT_PATTERN.test(instrument ?? '')) {
      throw new BadRequestException('Bad instrument');
    }
    return runOnOwner(req, () => this.orders.getDepth(instrument));
  }

  @ApiOperation({ summary: 'Cancel my order' })
  @ApiResponse({ status: 200, description: 'Cancelled' })
  @ApiResponse({ status: 400, description: 'Id is not a uuid' })
  @ApiResponse({ status: 404, description: 'No such order of this user' })
  @ApiResponse({ status: 409, description: 'Already filled or cancelled' })
  @ApiResponse({ status: 503, description: 'The server of this instrument is not reachable, try again' })
  @ApiResponse({ status: 504, description: 'No answer from that server, the result is unknown' })
  @ApiResponse({ status: 429, description: 'Too many cancels' })
  @Delete(':id')
  @UseGuards(OrderRateLimitGuard)
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    await runOnOwner(req, () => this.orders.cancelOrder(id, req.user.userId));
    this.feed.walletChanged(req.user.userId); // its funds are free again
  }
}
