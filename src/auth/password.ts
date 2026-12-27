import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto'
function scrypt(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
) {
  return new Promise<Buffer>((resolve, reject) =>
    scryptCallback(password, salt, keylen, options, (error, derived) =>
      error ? reject(error) : resolve(derived as Buffer),
    ),
  )
}
const N = 32768
const R = 8
const P = 1
const KEY_LENGTH = 64
const MAXMEM = 128 * 1024 * 1024
export async function hashPassword(password: string) {
  if (typeof password !== 'string' || password.length === 0 || password.length > 200)
    throw Error('Contraseña inválida')
  const salt = randomBytes(16)
  const derived = await scrypt(password, salt, KEY_LENGTH, {
    N,
    r: R,
    p: P,
    maxmem: MAXMEM,
  })
  return [
    'scrypt',
    N,
    R,
    P,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$')
}
function parse(stored: string) {
  if (typeof stored !== 'string') return null
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null
  const n = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n < 16384 ||
    n > 131072 ||
    (n & (n - 1)) !== 0 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 16 ||
    n * r > 4_194_304
  )
    return null
  let salt: Buffer
  let hash: Buffer
  try {
    salt = Buffer.from(parts[4], 'base64url')
    hash = Buffer.from(parts[5], 'base64url')
  } catch {
    return null
  }
  if (salt.length < 8 || hash.length < 16 || hash.length > 128) return null
  return { n, r, p, salt, hash }
}
export async function verifyPassword(password: string, stored: string) {
  if (typeof password !== 'string' || password.length > 200) return false
  const parsed = parse(stored)
  if (!parsed) return false
  try {
    const derived = await scrypt(password, parsed.salt, parsed.hash.length, {
      N: parsed.n,
      r: parsed.r,
      p: parsed.p,
      maxmem: Math.max(MAXMEM, parsed.n * parsed.r * 256),
    })
    return (
      derived.length === parsed.hash.length &&
      timingSafeEqual(derived, parsed.hash)
    )
  } catch {
    return false
  }
}
let dummy: Promise<string> | undefined
export function dummyPasswordHash() {
  dummy ??= hashPassword('musunet-dummy-password-not-valid')
  return dummy
}
