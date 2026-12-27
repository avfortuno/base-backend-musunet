import type { DatabaseConnection } from '../util/db.ts'
import type { AccessRole } from './tokens.ts'
type Row = Record<string, unknown>
export type AccountUser = {
  id: number
  email: string
  nombre: string
  activo: boolean
  roles: AccessRole[]
}
export function collectRoles(rows: Row[]): AccessRole[] {
  const map = new Map<number, Set<string>>()
  for (const row of rows) {
    const id = Number(row.rol_id)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    let privileges = map.get(id)
    if (!privileges) {
      privileges = new Set()
      map.set(id, privileges)
    }
    if (typeof row.privilegio === 'string' && row.privilegio.trim())
      privileges.add(row.privilegio.trim())
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, privileges]) => ({
      id: String(id),
      privilegios: [...privileges].sort(),
    }))
}
function toAccount(
  user: Row,
  roles: Row[],
  requireActive: boolean,
): AccountUser | null {
  const id = Number(user.id)
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const activo = user.activo === true || user.activo === 1
  if (requireActive && !activo) return null
  return {
    id,
    email: String(user.email),
    nombre: String(user.nombre ?? ''),
    activo,
    roles: collectRoles(roles),
  }
}
export async function findLocalUser(db: DatabaseConnection, email: string) {
  const sets = await db.readSets('app.auth_usuario_por_email', { email })
  const user = sets[0]?.[0] as Row | undefined
  if (!user) return null
  const account = toAccount(user, (sets[1] ?? []) as Row[], false)
  if (!account) return null
  const password_hash = String(user.password_hash ?? '')
  if (!password_hash) return null
  return { ...account, password_hash }
}
export async function findExternalAccount(
  db: DatabaseConnection,
  issuer: string,
  subject: string,
) {
  const sets = await db.readSets('app.auth_identidad_externa', {
    emisor: issuer,
    sujeto: subject,
  })
  const user = sets[0]?.[0] as Row | undefined
  if (!user) return null
  return toAccount(user, (sets[1] ?? []) as Row[], true)
}
export async function findUserRoles(
  db: DatabaseConnection,
  userId: number,
) {
  const sets = await db.readSets('app.auth_roles_usuario', {
    usuario_id: userId,
  })
  return collectRoles((sets[0] ?? []) as Row[])
}
