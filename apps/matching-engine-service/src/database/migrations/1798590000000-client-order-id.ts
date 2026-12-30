import { MigrationInterface, QueryRunner } from 'typeorm';

// The id which a client gives to an order. Old orders have none
export class ClientOrderId1798590000000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query('alter table orders add column "clientOrderId" varchar(64)');
    await db.query(`
      create unique index "UQ_orders_client_order_id" on orders ("ownerId", "clientOrderId")
      where "clientOrderId" is not null
    `);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query('alter table orders drop column "clientOrderId"'); // its index goes with it
  }
}
