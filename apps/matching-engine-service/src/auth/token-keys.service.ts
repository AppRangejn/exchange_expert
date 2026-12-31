import { Injectable } from '@nestjs/common';
import { createPrivateKey, createPublicKey, KeyObject } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

// ECDSA with the curve P-256. Also named when a token is checked: the token must
// not choose the algorithm. The library refuses others for such a key too, this
// is a second lock
export const TOKEN_ALGORITHM = 'ES256';

interface KeyPair {
  privateKey: string; // signs tokens
  publicKey: string; // only checks them
}

/**
 * The keys of the tokens, made by apps/keys/make-keys.mjs. A pair for each kind,
 * so one token is never accepted instead of the other. The files are read at
 * startup: with a wrong key the engine does not start.
 */
@Injectable()
export class TokenKeysService {
  readonly access = readPair('access.pem');
  readonly refresh = readPair('refresh.pem');
}

function readPair(name: string): KeyPair {
  const folder = process.env.TOKEN_KEYS_DIR;
  if (!folder) throw new Error('TOKEN_KEYS_DIR is not set');
  const file = join(folder, name);

  let key: KeyObject;
  try {
    key = createPrivateKey(readFileSync(file));
  } catch (err) {
    throw new Error(`Cannot read the key ${file}: ${(err as Error).message}`, { cause: err });
  }
  if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error(`The key ${file} must be an EC key with the curve P-256`);
  }
  return {
    privateKey: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString(),
  };
}
