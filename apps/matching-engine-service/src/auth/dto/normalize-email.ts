import { Transform } from 'class-transformer';

// Alice@Mail.com and alice@mail.com are the same person
export const NormalizeEmail = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));
