// Makes the keys of this installation, so no secret is kept in the repository.
// Usage: node make-keys.mjs <folder for token keys> <folder for the wallet secret>
//
// Runs before the services on every start, but a key which is there already is
// never changed: a new one would log everybody out.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [tokens, wallet] = process.argv.slice(2);
if (!tokens || !wallet) {
  console.error('Usage: node make-keys.mjs <token keys folder> <wallet secret folder>');
  process.exit(1);
}

// Only the private half is saved: the public one is calculated from it
const privateKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  });

function make(folder, name, create) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, name);
  if (existsSync(file)) return console.log(`${name}: kept`);

  // written in full under another name first: a stop in the middle must not
  // leave half a key. link, unlike rename, never replaces a file
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, create(), { mode: 0o400 });
  try {
    linkSync(draft, file);
    console.log(`${name}: made`);
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    console.log(`${name}: kept`); // somebody else was faster
  } finally {
    rmSync(draft);
  }
}

make(tokens, 'access.pem', privateKey);
make(tokens, 'refresh.pem', privateKey);
make(wallet, 'wallet-secret', () => randomBytes(32).toString('hex'));
