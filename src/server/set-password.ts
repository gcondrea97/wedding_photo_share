import { readFileSync } from 'node:fs';
import { passwordHash } from './services/password.ts';

const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
if (password.length < 14 || password.length > 256 || /[\r\n]/.test(password)) {
  throw new Error('Use 14–256 characters on one line.');
}
console.log('ADMIN_PASSWORD_HASH=' + await passwordHash(password));
