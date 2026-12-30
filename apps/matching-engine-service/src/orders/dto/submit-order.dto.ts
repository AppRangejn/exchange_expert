import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, Matches, Max, Min } from 'class-validator';
import { OrderSide } from '../../database/entities/order.entity';
import { INSTRUMENT_PATTERN } from '../../order-book/instrument';
import { MaxDecimals } from './max-decimals';

// settlement-service accepts up to 10 digits
const MAX_PRICE = 1_000_000_000;
// quantities are matched as JavaScript numbers, which hold about 16 digits:
// 10 000 000 with 8 decimals is the most that stays exact
const MAX_QUANTITY = 10_000_000;

const CLIENT_ORDER_ID = /^[A-Za-z0-9-]{8,64}$/;

export class SubmitOrderDto {
  @ApiProperty({ example: 'AAPL', pattern: INSTRUMENT_PATTERN.source })
  @Matches(INSTRUMENT_PATTERN)
  instrument: string;

  @ApiProperty({ enum: ['buy', 'sell'], example: 'buy' })
  @IsIn(['buy', 'sell'])
  side: OrderSide;

  @ApiProperty({ example: 100, minimum: 0.01, maximum: MAX_PRICE, description: 'Up to 2 decimals' })
  @IsNumber()
  @Min(0.01)
  @Max(MAX_PRICE)
  @MaxDecimals(2)
  price: number;

  @ApiProperty({ example: 1, minimum: 0.00000001, maximum: MAX_QUANTITY, description: 'Up to 8 decimals' })
  @IsNumber()
  @Min(0.00000001)
  @Max(MAX_QUANTITY)
  @MaxDecimals(8)
  quantity: number;

  @ApiPropertyOptional({
    example: '6f1c2a9e-order-1',
    pattern: CLIENT_ORDER_ID.source,
    description: 'Any id, new for every order. Sent again with the same id, an order is not placed twice',
  })
  @IsOptional()
  @Matches(CLIENT_ORDER_ID)
  clientOrderId?: string;
}
