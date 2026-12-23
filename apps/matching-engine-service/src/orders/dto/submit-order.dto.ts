import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNumber, Matches, Max, Min, ValidateBy, ValidationOptions } from 'class-validator';
import { OrderSide } from '../entities/order.entity';

// every instrument creates a lock and a db row, so random strings are refused
export const INSTRUMENT_PATTERN = /^[A-Z0-9]{1,12}$/;

// the same upper bound for both, settlement-service accepts up to 10 digits
const MAX_VALUE = 1_000_000_000;

// more decimals than the db column would be rounded silently, so refuse them.
// (maxDecimalPlaces of @IsNumber crashes on numbers like 1e-8)
function MaxDecimals(places: number, options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'maxDecimals',
      validator: {
        validate: (value) => typeof value === 'number' && Number(value.toFixed(places)) === value,
        defaultMessage: (args) => `${args?.property} allows at most ${places} decimal places`,
      },
    },
    options,
  );
}

export class SubmitOrderDto {
  @ApiProperty({ example: 'ABC', pattern: INSTRUMENT_PATTERN.source })
  @Matches(INSTRUMENT_PATTERN)
  instrument: string;

  @ApiProperty({ enum: ['buy', 'sell'], example: 'buy' })
  @IsIn(['buy', 'sell'])
  side: OrderSide;

  @ApiProperty({ example: 100, minimum: 0.01, maximum: MAX_VALUE, description: 'Up to 2 decimals' })
  @IsNumber()
  @Min(0.01)
  @Max(MAX_VALUE)
  @MaxDecimals(2)
  price: number;

  @ApiProperty({ example: 1, minimum: 0.00000001, maximum: MAX_VALUE, description: 'Up to 8 decimals' })
  @IsNumber()
  @Min(0.00000001)
  @Max(MAX_VALUE)
  @MaxDecimals(8)
  quantity: number;
}
