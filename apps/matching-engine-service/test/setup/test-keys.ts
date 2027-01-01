import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '../../../keys/make-keys.mjs');

export function makeKeys(folder = mkdtempSync(join(tmpdir(), 'keys-'))) {
  const wallet = join(folder, 'wallet');
  const redis = join(folder, 'redis');
  const database = join(folder, 'database');
  const output = execFileSync('node', [SCRIPT, folder, wallet, redis, database], {
    encoding: 'utf8',
  });
  return {
    folder,
    walletSecretFile: join(wallet, 'wallet-secret'),
    redisPasswordFile: join(redis, 'redis-password'),
    databasePasswordFile: join(database, 'database-password'),
    output,
  };
}

// keys made by the same script as in Docker, new ones for every test file
export function useTestKeys() {
  const keys = makeKeys();
  process.env.TOKEN_KEYS_DIR = keys.folder;
  process.env.WALLET_SECRET_FILE = keys.walletSecretFile;
  return keys;
}
