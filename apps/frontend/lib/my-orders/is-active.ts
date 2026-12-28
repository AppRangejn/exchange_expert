import type { Order } from './types';

// an active order can still be filled or cancelled
export const isActive = (o: Order) => o.status === 'open' || o.status === 'partially_filled';
