import { Router } from 'express'
import { action } from '../routes/action.ts'
import type { AuthMode } from '../auth/router.ts'
import type { DatabaseConnection } from '../util/db.ts'
import * as schema from './validators.ts'
import {
  AdminIdentitiesController,
  AdminRolesController,
  AdminUsersController,
  assignUserRoles,
  createIdentity,
  createRole,
  createUser,
  deleteIdentity,
  deleteRole,
  deleteUser,
  getIdentity,
  getRole,
  getUser,
  updateIdentity,
  updateRole,
  updateUser,
} from './controller.ts'
export function adminRouter(
  db: DatabaseConnection,
  mode: AuthMode = 'local',
  oidcIssuer?: string,
) {
  const router = Router({ strict: true, caseSensitive: true })
  const users = new AdminUsersController(db)
  const roles = new AdminRolesController(db)
  const identities = new AdminIdentitiesController(db)

  router.post(
    '/usuarios/table',
    action(schema.usersTable, (query) => users.readTable(query), 'query'),
  )
  router.post(
    '/usuarios/crear',
    action(schema.userCreate, (input, actor) => createUser(db, input, actor, mode, oidcIssuer)),
  )
  router.post(
    '/usuarios/obtener',
    action(schema.byId, (input) => getUser(db, input)),
  )
  router.put(
    '/usuarios/actualizar',
    action(schema.userUpdate, (input, actor) => updateUser(db, input, actor, mode, oidcIssuer)),
  )
  router.delete(
    '/usuarios/eliminar',
    action(schema.byId, (input, actor) => deleteUser(db, input, actor, mode, oidcIssuer)),
  )
  router.post(
    '/usuarios/asignar-roles',
    action(schema.userAssignRoles, (input, actor) =>
      assignUserRoles(db, input, actor, mode, oidcIssuer),
    ),
  )

  router.post(
    '/roles/table',
    action(schema.rolesTable, (query) => roles.readTable(query), 'query'),
  )
  router.post(
    '/roles/crear',
    action(schema.roleCreate, (input, actor) => createRole(db, input, actor, mode, oidcIssuer)),
  )
  router.post(
    '/roles/obtener',
    action(schema.byId, (input) => getRole(db, input)),
  )
  router.put(
    '/roles/actualizar',
    action(schema.roleUpdate, (input, actor) => updateRole(db, input, actor, mode, oidcIssuer)),
  )
  router.delete(
    '/roles/eliminar',
    action(schema.byId, (input, actor) => deleteRole(db, input, actor, mode, oidcIssuer)),
  )

  router.post(
    '/identidades/table',
    action(
      schema.identitiesTable,
      (query) => identities.readTable(query),
      'query',
    ),
  )
  router.post(
    '/identidades/crear',
    action(schema.identityCreate, (input, actor) =>
      createIdentity(db, input, actor, mode, oidcIssuer),
    ),
  )
  router.post(
    '/identidades/obtener',
    action(schema.byId, (input) => getIdentity(db, input)),
  )
  router.put(
    '/identidades/actualizar',
    action(schema.identityUpdate, (input, actor) =>
      updateIdentity(db, input, actor, mode, oidcIssuer),
    ),
  )
  router.delete(
    '/identidades/eliminar',
    action(schema.byId, (input, actor) =>
      deleteIdentity(db, input, actor, mode, oidcIssuer),
    ),
  )
  return router
}
