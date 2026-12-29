import { ValidateBy, ValidationOptions } from 'class-validator';

// more decimals than the db column would be rounded silently, so refuse them.
// (maxDecimalPlaces of @IsNumber crashes on numbers like 1e-8)
export function MaxDecimals(places: number, options?: ValidationOptions) {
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
