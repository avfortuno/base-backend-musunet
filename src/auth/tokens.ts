import { SignJWT } from 'jose'
import type { Auth } from '../middleware/auth.ts'
export type AccessRole = { id: string; privilegios: string[] }
export const ACCESS_TOKEN_TTL_SECONDS = 900
export async function signAccessToken(
  auth: Auth,
  userId: number | string,
  roles: AccessRole[],
) {
  if (!roles.length) throw Error('Sin roles activos')
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ roles })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(userId))
    .setIssuer(auth.issuer)
    .setAudience(auth.audience)
    .setIssuedAt(now)
    .setExpirationTime(now + ACCESS_TOKEN_TTL_SECONDS)
    .sign(new TextEncoder().encode(auth.secret))
}
