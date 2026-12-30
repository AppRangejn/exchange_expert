export interface Balance {
  asset: string;
  available: string;
  reserved: string; // by waiting orders
}
