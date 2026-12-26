import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export async function passwordHash(message: string, salt = randomBytes(16).toString('hex')) {
  const key = await promisify(argon2)('argon2id', {
    message, nonce: Buffer.from(salt, 'hex'), memory: 65536, passes: 3, parallelism: 1, tagLength: 32,
  });
  return salt + ':' + key.toString('hex');
}

export async function matchesPassword(password: string, hash: string) {
  const candidate = await passwordHash(password, hash.split(':')[0]);
  return timingSafeEqual(Buffer.from(candidate), Buffer.from(hash));
}
