import type { Order, OrderStatus } from '../../src/database/entities/order.entity';

// stands in for the one statement which saves the orders met by a new one;
// answers like TypeORM: [rows, how many were changed]
export function fakeDb(find: (id: string) => Order | undefined, save: (order: Order) => unknown) {
  return {
    query: async (_: string, [ids, remaining, statuses]: [string[], string[], OrderStatus[]]) => {
      const found = ids.flatMap((id, i) => {
        const order = find(id);
        return order
          ? [{ ...order, remainingQuantity: remaining[i], status: statuses[i] }]
          : [];
      });
      found.forEach(save);
      return [[], found.length];
    },
  };
}
