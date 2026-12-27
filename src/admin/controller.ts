import sql from 'mssql'
import { resp } from '../models/resp.ts'
import { TableController } from '../controllers/table.ts'
import { hashPassword } from '../auth/password.ts'
import type { AuthMode } from '../auth/router.ts'
import { runAudited, type AuditActor } from '../services/audit.ts'
import type { DatabaseConnection } from '../util/db.ts'
const withId = {
  ok: sql.Int,
  err: sql.Int,
  msg: sql.NVarChar(500),
  id: sql.Int,
}
const outputId = (result: { result?: { output?: Record<string, unknown> } }) =>
  Number(result.result?.output?.id)
function actorNumber(value: string) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0
}
function policy(actor: AuditActor, mode: AuthMode, oidcIssuer?: string) {
  return {
    actor_id: actorNumber(actor.userId),
    rol_id: actorNumber(actor.roleId),
    auth_mode: mode,
    oidc_issuer: {
      type: sql.NVarChar(500),
      val: mode === 'oidc' ? (oidcIssuer ?? null) : null,
    },
  }
}
export class AdminUsersController extends TableController {
  constructor(db: DatabaseConnection) {
    super('app.admin_usuarios_listar', db, 'sql')
  }
}
export class AdminRolesController extends TableController {
  constructor(db: DatabaseConnection) {
    super('app.admin_roles_listar', db, 'sql')
  }
}
export class AdminIdentitiesController extends TableController {
  constructor(db: DatabaseConnection) {
    super('app.admin_identidades_listar', db, 'sql')
  }
}
export async function createUser(
  db: DatabaseConnection,
  input: {
    email: string
    nombre: string
    password: string
    activo: boolean
    roles: number[]
  },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const password_hash = await hashPassword(input.password)
  const result = await runAudited(
    db,
    actor,
    'admin.usuario.crear',
    (tx) =>
      tx.executeNonReaderSP(
        'app.admin_usuario_crear',
        {
          email: input.email,
          nombre: input.nombre,
          password_hash,
          activo: input.activo,
          roles_json: JSON.stringify(input.roles),
          ...policy(actor, mode, oidcIssuer),
        },
        withId,
      ),
    (response) => String(outputId(response) || ''),
  )
  if (result.status !== 200) return result
  return resp(201, 'OK', { id: outputId(result) })
}
export async function updateUser(
  db: DatabaseConnection,
  input: { id: number; email: string; nombre: string; activo: boolean },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.usuario.actualizar',
    (tx) =>
      tx.executeNonReaderSP('app.admin_usuario_actualizar', {
        id: input.id,
        email: input.email,
        nombre: input.nombre,
        activo: input.activo,
        ...policy(actor, mode, oidcIssuer),
      }),
    () => String(input.id),
  )
  if (result.status !== 200) return result
  return resp(200, 'OK', { id: input.id })
}
export async function deleteUser(
  db: DatabaseConnection,
  input: { id: number },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.usuario.eliminar',
    (tx) =>
      tx.executeNonReaderSP('app.admin_usuario_eliminar', {
        id: input.id,
        ...policy(actor, mode, oidcIssuer),
      }),
    () => String(input.id),
  )
  if (result.status !== 200) return result
  return resp(200, 'OK', { id: input.id })
}
export async function assignUserRoles(
  db: DatabaseConnection,
  input: { id: number; roles: number[] },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.usuario.asignar_roles',
    (tx) =>
      tx.executeNonReaderSP('app.admin_usuario_asignar_roles', {
        id: input.id,
        roles_json: JSON.stringify(input.roles),
        ...policy(actor, mode, oidcIssuer),
      }),
    () => String(input.id),
  )
  if (result.status !== 200) return result
  return resp(200, 'OK', { id: input.id })
}
export async function getUser(
  db: DatabaseConnection,
  input: { id: number },
) {
  const sets = await db.readSets('app.admin_usuarios_obtener', { id: input.id })
  const user = sets[0]?.[0]
  if (!user) return resp(404, 'Registro inexistente')
  return resp(200, 'OK', {
    ...user,
    roles: sets[1] ?? [],
    identidades: sets[2] ?? [],
  })
}
export async function createRole(
  db: DatabaseConnection,
  input: {
    nombre: string
    activo: boolean
    esAdmin: boolean
    privilegios: string[]
  },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.rol.crear',
    (tx) =>
      tx.executeNonReaderSP(
        'app.admin_rol_crear',
        {
          nombre: input.nombre,
          activo: input.activo,
          es_admin: input.esAdmin,
          privilegios_json: JSON.stringify(input.privilegios),
          ...policy(actor, mode, oidcIssuer),
        },
        withId,
      ),
    (response) => String(outputId(response) || ''),
  )
  if (result.status !== 200) return result
  return resp(201, 'OK', { id: outputId(result) })
}
export async function updateRole(
  db: DatabaseConnection,
  input: {
    id: number
    nombre: string
    activo: boolean
    esAdmin: boolean
    privilegios: string[]
  },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.rol.actualizar',
    (tx) =>
      tx.executeNonReaderSP('app.admin_rol_actualizar', {
        id: input.id,
        nombre: input.nombre,
        activo: input.activo,
        es_admin: input.esAdmin,
        privilegios_json: JSON.stringify(input.privilegios),
        ...policy(actor, mode, oidcIssuer),
      }),
    () => String(input.id),
  )
  if (result.status !== 200) return result
  return resp(200, 'OK', { id: input.id })
}
export async function deleteRole(
  db: DatabaseConnection,
  input: { id: number },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.rol.eliminar',
    (tx) =>
      tx.executeNonReaderSP('app.admin_rol_eliminar', {
        id: input.id,
        ...policy(actor, mode, oidcIssuer),
      }),
    () => String(input.id),
  )
  if (result.status !== 200) return result
  return resp(200, 'OK', { id: input.id })
}
export async function getRole(db: DatabaseConnection, input: { id: number }) {
  const sets = await db.readSets('app.admin_roles_obtener', { id: input.id })
  const role = sets[0]?.[0]
  if (!role) return resp(404, 'Registro inexistente')
  const privilegios = (sets[1] ?? [])
    .map((row) => row.clave)
    .filter((value): value is string => typeof value === 'string')
  return resp(200, 'OK', { ...role, privilegios })
}
export async function createIdentity(
  db: DatabaseConnection,
  input: {
    usuarioId: number
    emisor: string
    sujeto: string
    activo: boolean
  },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.identidad.crear',
    (tx) =>
      tx.executeNonReaderSP(
        'app.admin_identidad_crear',
        {
          usuario_id: input.usuarioId,
          emisor: input.emisor,
          sujeto: input.sujeto,
          activo: input.activo,
          ...policy(actor, mode, oidcIssuer),
        },
        withId,
      ),
    (response) => String(outputId(response) || ''),
  )
  if (result.status !== 200) return result
  return resp(201, 'OK', { id: outputId(result) })
}
export async function updateIdentity(
  db: DatabaseConnection,
  input: {
    id: number
    usuarioId: number
    emisor: string
    sujeto: string
    activo: boolean
  },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.identidad.actualizar',
    (tx) =>
      tx.executeNonReaderSP('app.admin_identidad_actualizar', {
        id: input.id,
        usuario_id: input.usuarioId,
        emisor: input.emisor,
        sujeto: input.sujeto,
        activo: input.activo,
        ...policy(actor, mode, oidcIssuer),
      }),
    () => String(input.id),
  )
  if (result.status !== 200) return result
  return resp(200, 'OK', { id: input.id })
}
export async function deleteIdentity(
  db: DatabaseConnection,
  input: { id: number },
  actor: AuditActor,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const result = await runAudited(
    db,
    actor,
    'admin.identidad.eliminar',
    (tx) =>
      tx.executeNonReaderSP('app.admin_identidad_eliminar', {
        id: input.id,
        ...policy(actor, mode, oidcIssuer),
      }),
    () => String(input.id),
  )
  if (result.status !== 200) return result
  return resp(200, 'OK', { id: input.id })
}
export async function getIdentity(
  db: DatabaseConnection,
  input: { id: number },
) {
  const sets = await db.readSets('app.admin_identidades_obtener', {
    id: input.id,
  })
  const identity = sets[0]?.[0]
  if (!identity) return resp(404, 'Registro inexistente')
  return resp(200, 'OK', identity)
}
