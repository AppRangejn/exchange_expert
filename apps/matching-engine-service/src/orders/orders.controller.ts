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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrdersService } from './orders.service';
import { OrderRateLimitGuard } from './order-rate-limit.guard';
import { INSTRUMENT_PATTERN, SubmitOrderDto } from './dto/submit-order.dto';
import { IncomingRequest, runOnOwner } from './owner-forwarder';

interface AuthenticatedRequest extends IncomingRequest {
  user: { userId: string; email: string };
}

@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @UseGuards(OrderRateLimitGuard)
  submit(@Body() dto: SubmitOrderDto, @Request() req: AuthenticatedRequest) {
    return runOnOwner(req, () => this.orders.submitOrder(dto, req.user.userId));
  }

  @Get()
  listOwn(@Request() req: AuthenticatedRequest) {
    return this.orders.listOwn(req.user.userId);
  }

  @Get('book')
  getDepth(@Query('instrument') instrument: string, @Request() req: AuthenticatedRequest) {
    if (!INSTRUMENT_PATTERN.test(instrument ?? '')) {
      throw new BadRequestException('Bad instrument');
    }
    return runOnOwner(req, () => this.orders.getDepth(instrument));
  }

  @Delete(':id')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    return runOnOwner(req, () => this.orders.cancelOrder(id, req.user.userId));
  }
}
