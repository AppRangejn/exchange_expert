import { readFileSync } from 'fs';

const MIN_LENGTH = 32;

// A secret from a file, the setting has only its path: values of settings are
// easy to see, for example with "docker inspect". Called at startup, so a
// service with no secret or a weak one does not start
export function secretFromFile(setting: string): string {
  const file = process.env[setting];
  if (!file) throw new Error(`${setting} is not set`);
  const secret = readFileSync(file, 'utf8').trim();
  if (secret.length < MIN_LENGTH) {
    throw new Error(`The secret in ${file} must have at least ${MIN_LENGTH} characters`);
  }
  return secret;
}
