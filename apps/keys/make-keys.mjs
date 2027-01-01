// Makes the keys of this installation, so no secret is kept in the repository.
// Usage: node make-keys.mjs <token keys folder> <wallet secret folder>
//          <Redis password folder> <database password folder>
//
// Runs before the services on every start, but a key which is there already is
// never changed: a new one would log everybody out.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { chownSync, existsSync, linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [tokens, wallet, redis, database] = process.argv.slice(2);
if (!tokens || !wallet || !redis || !database) {
  console.error(
    'Usage: node make-keys.mjs <token keys folder> <wallet secret folder> ' +
      '<Redis password folder> <database password folder>',
  );
  process.exit(1);
}

// Only the private half is saved: the public one is calculated from it
const privateKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  });

// The services run as the user "node" of their image, and only the owner can read
// a key. This job is root in Docker; without Docker the files are already ours
const SERVICE_USER = 1000;
function giveToServices(file) {
  if (process.getuid?.() === 0) chownSync(file, SERVICE_USER, SERVICE_USER);
}

function make(folder, name, create) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, name);
  if (existsSync(file)) {
    giveToServices(file); // made by an older version, for root
    return console.log(`${name}: kept`);
  }

  // written in full under another name first: a stop in the middle must not
  // leave half a key. link, unlike rename, never replaces a file
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, create(), { mode: 0o400 });
  giveToServices(draft);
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
make(redis, 'redis-password', () => randomBytes(32).toString('hex'));
make(database, 'database-password', () => randomBytes(32).toString('hex'));
