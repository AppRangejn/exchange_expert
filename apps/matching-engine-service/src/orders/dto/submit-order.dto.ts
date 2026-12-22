import { IsIn, IsNumber, IsPositive, Matches } from 'class-validator';
import { OrderSide } from '../entities/order.entity';

// every instrument creates a lock and a db row, so random strings are refused
export const INSTRUMENT_PATTERN = /^[A-Z0-9]{1,12}$/;

export class SubmitOrderDto {
  @Matches(INSTRUMENT_PATTERN)
  instrument: string;

  @IsIn(['buy', 'sell'])
  side: OrderSide;

  @IsNumber()
  @IsPositive()
  price: number;

  @IsNumber()
  @IsPositive()
  quantity: number;
}
