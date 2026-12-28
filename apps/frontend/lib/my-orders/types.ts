export interface Order {
  id: string;
  instrument: string;
  side: 'buy' | 'sell';
  price: string;
  quantity: string;
  remainingQuantity: string;
  status: 'open' | 'partially_filled' | 'filled' | 'cancelled';
}
