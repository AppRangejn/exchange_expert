import { IsISO8601, IsUUID, Matches } from 'class-validator';

const POSITIVE_DECIMAL = /^(?=.*[1-9])\d{1,10}(\.\d{1,8})?$/;

// a trade event, as matching-engine-service puts it into the queue
export class SettleTradeDto {
  @IsUUID()
  tradeId: string;

  @Matches(/^[A-Z0-9]{1,12}$/)
  instrument: string;

  @IsUUID()
  buyOrderId: string;

  @IsUUID()
  sellOrderId: string;

  @IsUUID()
  buyerId: string;

  @IsUUID()
  sellerId: string;

  @Matches(POSITIVE_DECIMAL)
  price: string;

  @Matches(POSITIVE_DECIMAL)
  quantity: string;

  @IsISO8601()
  executedAt: string;
}
