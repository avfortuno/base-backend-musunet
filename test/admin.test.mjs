import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { SignJWT } from 'jose'
import { appFactory } from '../src/app.ts'
import { ADMIN_PRIVILEGES } from '../scripts/lib/admin-privileges.mjs'
import { FakeDb } from './support/fake-db.mjs'
const auth = {
  issuer: 'musunet-test',
  audience: 'musunet-api',
  secret: randomBytes(32).toString('hex'),
}
const adminRole = {
  id: 1,
  nombre: 'admin',
  activo: true,
  esAdmin: true,
  privilegios: [
    ...ADMIN_PRIVILEGES,
    'POST /api/items/table',
    'POST /api/items/obtener',
  ],
}
function seed() {
  return {
    users: [
      {
        id: 1,
        email: 'admin@ejemplo.cl',
        nombre: 'Admin',
        password_hash: 'hash-sintetico',
        activo: true,
      },
      {
        id: 2,
        email: 'operador@ejemplo.cl',
        nombre: 'Operador',
        password_hash: 'hash-sintetico',
        activo: true,
      },
    ],
    roles: [
      adminRole,
      {
        id: 2,
        nombre: 'operador',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/table'],
      },
    ],
    userRoles: [
      { usuario_id: 1, rol_id: 1 },
      { usuario_id: 2, rol_id: 2 },
    ],
    identities: [],
    nextId: { users: 3, roles: 3, identities: 1, items: 1 },
  }
}
async function tokenFor(sub, roles) {
  return new SignJWT({ roles })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setIssuer(auth.issuer)
    .setAudience(auth.audience)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(auth.secret))
}
const adminToken = await tokenFor('1', [
  { id: '1', privilegios: [...ADMIN_PRIVILEGES] },
])
const operatorToken = await tokenFor('2', [
  { id: '2', privilegios: ['POST /api/items/table'] },
])
async function start(app) {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
async function call(base, path, options = {}) {
  const headers = { 'content-type': 'application/json' }
  if (options.token) headers.authorization = 'Bearer ' + options.token
  if (options.rol) headers.rol = options.rol
  const response = await fetch(base + '/api/admin' + path, {
    method: options.method ?? 'POST',
    headers,
    body: options.body === undefined ? '{}' : JSON.stringify(options.body),
  })
  return { status: response.status, body: await response.json() }
}
test('administración exige 401 y 403 según privilegios', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    assert.equal((await call(server.base, '/usuarios/table')).status, 401)
    assert.equal(
      (
        await call(server.base, '/usuarios/table', {
          token: operatorToken,
          rol: '2',
        })
      ).status,
      403,
    )
    assert.equal(
      (
        await call(server.base, '/usuarios/table', {
          token: adminToken,
          rol: '3',
        })
      ).status,
      403,
    )
    const ok = await call(server.base, '/usuarios/table', {
      token: adminToken,
      rol: '1',
    })
    assert.equal(ok.status, 200)
    assert.equal(ok.body.totalRows, 2)
    assert.equal(ok.body.data.length, 2)
  } finally {
    await server.close()
  }
})
test('CRUD de roles, usuarios e identidades con validación estricta', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const role = await call(server.base, '/roles/crear', {
      token: adminToken,
      rol: '1',
      body: {
        nombre: 'auditor',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/table'],
      },
    })
    assert.equal(role.status, 201)
    assert.ok(role.body.data.id > 2)
    const roleId = role.body.data.id
    const duplicateRole = await call(server.base, '/roles/crear', {
      token: adminToken,
      rol: '1',
      body: {
        nombre: 'auditor',
        activo: true,
        esAdmin: false,
        privilegios: [],
      },
    })
    assert.equal(duplicateRole.status, 422)
    assert.equal(duplicateRole.body.msg, 'Rol duplicado')
    const gotRole = await call(server.base, '/roles/obtener', {
      token: adminToken,
      rol: '1',
      body: { id: roleId },
    })
    assert.equal(gotRole.status, 200)
    assert.deepEqual(gotRole.body.data.privilegios, ['POST /api/items/table'])
    const updatedRole = await call(server.base, '/roles/actualizar', {
      token: adminToken,
      rol: '1',
      method: 'PUT',
      body: {
        id: roleId,
        nombre: 'auditor',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/table', 'POST /api/items/obtener'],
      },
    })
    assert.equal(updatedRole.status, 200)
    const rolePage = await call(server.base, '/roles/table', {
      token: adminToken,
      rol: '1',
      body: {},
    })
    assert.equal(rolePage.status, 200)
    assert.ok(rolePage.body.totalRows >= 3)

    const user = await call(server.base, '/usuarios/crear', {
      token: adminToken,
      rol: '1',
      body: {
        email: 'Nuevo@Ejemplo.CL',
        nombre: 'Nuevo Usuario',
        password: 'ClaveSegura123',
        activo: true,
        roles: [roleId],
      },
    })
    assert.equal(user.status, 201)
    const userId = user.body.data.id
    const duplicateUser = await call(server.base, '/usuarios/crear', {
      token: adminToken,
      rol: '1',
      body: {
        email: 'nuevo@ejemplo.cl',
        nombre: 'Otro',
        password: 'ClaveSegura123',
        activo: true,
        roles: [],
      },
    })
    assert.equal(duplicateUser.status, 422)
    assert.equal(duplicateUser.body.msg, 'Correo duplicado')
    const unknownField = await call(server.base, '/usuarios/crear', {
      token: adminToken,
      rol: '1',
      body: {
        email: 'otro@ejemplo.cl',
        nombre: 'Otro',
        password: 'ClaveSegura123',
        activo: true,
        roles: [],
        esAdmin: true,
      },
    })
    assert.equal(unknownField.status, 400)
    const stored = db.data.users.find((row) => row.id === userId)
    assert.equal(stored.email, 'nuevo@ejemplo.cl')
    assert.match(stored.password_hash, /^scrypt\$/)
    assert.notEqual(stored.password_hash, 'ClaveSegura123')
    const gotUser = await call(server.base, '/usuarios/obtener', {
      token: adminToken,
      rol: '1',
      body: { id: userId },
    })
    assert.equal(gotUser.status, 200)
    assert.equal(gotUser.body.data.email, 'nuevo@ejemplo.cl')
    assert.equal(gotUser.body.data.roles.length, 1)
    assert.deepEqual(gotUser.body.data.identidades, [])
    const updatedUser = await call(server.base, '/usuarios/actualizar', {
      token: adminToken,
      rol: '1',
      method: 'PUT',
      body: {
        id: userId,
        email: 'nuevo@ejemplo.cl',
        nombre: 'Nuevo Corregido',
        activo: false,
      },
    })
    assert.equal(updatedUser.status, 200)
    assert.equal(db.data.users.find((row) => row.id === userId).activo, false)
    const assigned = await call(server.base, '/usuarios/asignar-roles', {
      token: adminToken,
      rol: '1',
      body: { id: userId, roles: [2, roleId, 2] },
    })
    assert.equal(assigned.status, 200)
    assert.deepEqual(
      db.data.userRoles
        .filter((row) => row.usuario_id === userId)
        .map((row) => row.rol_id)
        .sort((a, b) => a - b),
      [2, roleId],
    )

    const identity = await call(server.base, '/identidades/crear', {
      token: adminToken,
      rol: '1',
      body: {
        usuarioId: userId,
        emisor: 'https://id.example.cl',
        sujeto: 'sub-123',
        activo: true,
      },
    })
    assert.equal(identity.status, 201)
    const identityId = identity.body.data.id
    const duplicateIdentity = await call(server.base, '/identidades/crear', {
      token: adminToken,
      rol: '1',
      body: {
        usuarioId: userId,
        emisor: 'https://id.example.cl',
        sujeto: 'sub-123',
        activo: true,
      },
    })
    assert.equal(duplicateIdentity.status, 422)
    assert.equal(duplicateIdentity.body.msg, 'Identidad duplicada')
    const gotIdentity = await call(server.base, '/identidades/obtener', {
      token: adminToken,
      rol: '1',
      body: { id: identityId },
    })
    assert.equal(gotIdentity.status, 200)
    assert.equal(gotIdentity.body.data.usuarioId, userId)
    const updatedIdentity = await call(server.base, '/identidades/actualizar', {
      token: adminToken,
      rol: '1',
      method: 'PUT',
      body: {
        id: identityId,
        usuarioId: userId,
        emisor: 'https://id.example.cl',
        sujeto: 'sub-123',
        activo: false,
      },
    })
    assert.equal(updatedIdentity.status, 200)
    const identityPage = await call(server.base, '/identidades/table', {
      token: adminToken,
      rol: '1',
      body: {},
    })
    assert.equal(identityPage.status, 200)
    assert.equal(identityPage.body.totalRows, 1)
    const deletedIdentity = await call(server.base, '/identidades/eliminar', {
      token: adminToken,
      rol: '1',
      method: 'DELETE',
      body: { id: identityId },
    })
    assert.equal(deletedIdentity.status, 200)
    assert.equal(db.data.identities.length, 0)
    const invalidQuery = await call(server.base, '/usuarios/table?pageSize=101', {
      token: adminToken,
      rol: '1',
    })
    assert.equal(invalidQuery.status, 400)
    const auditJson = JSON.stringify(db.data.audit)
    assert.ok(!auditJson.includes('ClaveSegura123'))
    assert.ok(!auditJson.includes('scrypt$'))
    assert.ok(!auditJson.includes('nuevo@ejemplo.cl'))
    assert.ok(!auditJson.includes('POST /api/items/obtener'))
  } finally {
    await server.close()
  }
})
test('protege al último administrador efectivo en bajas y permisos', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    for (const [path, method, body, message] of [
      [
        '/usuarios/actualizar',
        'PUT',
        {
          id: 1,
          email: 'admin@ejemplo.cl',
          nombre: 'Admin',
          activo: false,
        },
        'Debe quedar al menos un administrador efectivo activo',
      ],
      [
        '/usuarios/eliminar',
        'DELETE',
        { id: 1 },
        'Debe quedar al menos un administrador efectivo activo',
      ],
      [
        '/usuarios/asignar-roles',
        'POST',
        { id: 1, roles: [2] },
        'No puedes modificar tus propios roles',
      ],
      [
        '/roles/actualizar',
        'PUT',
        {
          id: 1,
          nombre: 'admin',
          activo: false,
          esAdmin: true,
          privilegios: adminRole.privilegios,
        },
        'Debe quedar al menos un administrador efectivo activo',
      ],
      [
        '/roles/eliminar',
        'DELETE',
        { id: 1 },
        'Debe quedar al menos un administrador efectivo activo',
      ],
    ]) {
      const response = await call(server.base, path, {
        token: adminToken,
        rol: '1',
        method,
        body,
      })
      assert.equal(response.status, 422, path)
      assert.equal(response.body.msg, message, path)
    }
    for (const privilegios of [
      [],
      ['POST /api/items/table'],
      ['POST /api/admin/usuarios/table'],
      ADMIN_PRIVILEGES.slice(0, -1),
    ]) {
      const response = await call(server.base, '/roles/actualizar', {
        token: adminToken,
        rol: '1',
        method: 'PUT',
        body: {
          id: 1,
          nombre: 'admin-cambiado',
          activo: true,
          esAdmin: true,
          privilegios,
        },
      })
      assert.equal(response.status, 422)
      assert.equal(
        response.body.msg,
        'Debe quedar al menos un administrador efectivo activo',
      )
      const role = db.data.roles.find((row) => row.id === 1)
      assert.equal(role.nombre, 'admin')
      assert.deepEqual(role.privilegios, adminRole.privilegios)
    }
    assert.equal(db.data.users.find((user) => user.id === 1).activo, true)
    assert.equal(db.data.roles.find((role) => role.id === 1).activo, true)
    const rejectedAudit = db.data.audit.filter(
      (entry) => entry.resultado === 'rejected',
    )
    assert.equal(rejectedAudit.length, 9)
    const second = await call(server.base, '/usuarios/crear', {
      token: adminToken,
      rol: '1',
      body: {
        email: 'admin2@ejemplo.cl',
        nombre: 'Admin 2',
        password: 'ClaveSegura123',
        activo: true,
        roles: [1],
      },
    })
    assert.equal(second.status, 201)
    const secondId = second.body.data.id
    const secondToken = await tokenFor(String(secondId), [
      { id: '1', privilegios: adminRole.privilegios },
    ])
    const deactivated = await call(server.base, '/usuarios/actualizar', {
      token: adminToken,
      rol: '1',
      method: 'PUT',
      body: {
        id: 1,
        email: 'admin@ejemplo.cl',
        nombre: 'Admin',
        activo: false,
      },
    })
    assert.equal(deactivated.status, 200)
    const last = await call(server.base, '/usuarios/eliminar', {
      token: secondToken,
      rol: '1',
      method: 'DELETE',
      body: { id: secondId },
    })
    assert.equal(last.status, 422)
    assert.equal(
      last.body.msg,
      'Debe quedar al menos un administrador efectivo activo',
    )
  } finally {
    await server.close()
  }
})
test('C1 delega solo dentro de la autoridad vigente del administrador', async () => {
  const db = new FakeDb(seed())
  const lowPrivileges = [
    'PUT /api/admin/roles/actualizar',
    'DELETE /api/admin/roles/eliminar',
    'POST /api/admin/roles/crear',
    'POST /api/admin/usuarios/asignar-roles',
    'PUT /api/admin/identidades/actualizar',
  ]
  db.data.roles.push({
    id: 3,
    nombre: 'admin_limitado',
    activo: true,
    esAdmin: true,
    privilegios: [...lowPrivileges],
  })
  db.data.roles.push({
    id: 4,
    nombre: 'no_admin',
    activo: true,
    esAdmin: false,
    privilegios: ['POST /api/admin/roles/crear'],
  })
  db.data.users.push({
    id: 3,
    email: 'limitado@ejemplo.cl',
    nombre: 'Limitado',
    password_hash: 'hash-sintetico',
    activo: true,
  })
  db.data.users.push({
    id: 4,
    email: 'no-admin@ejemplo.cl',
    nombre: 'No Admin',
    password_hash: 'hash-sintetico',
    activo: true,
  })
  db.data.userRoles.push({ usuario_id: 3, rol_id: 3 })
  db.data.userRoles.push({ usuario_id: 4, rol_id: 4 })
  db.data.identities.push({
    id: 1,
    usuario_id: 1,
    emisor: 'https://id.example.cl',
    sujeto: 'Sub-Alto',
    activo: true,
  })
  db.data.nextId = { users: 5, roles: 5, identities: 2, items: 1 }
  const lowToken = await tokenFor('3', [
    { id: '3', privilegios: [...lowPrivileges] },
  ])
  const nonAdminToken = await tokenFor('4', [
    { id: '4', privilegios: ['POST /api/admin/roles/crear'] },
  ])
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const selfGrant = await call(server.base, '/roles/actualizar', {
      token: lowToken,
      rol: '3',
      method: 'PUT',
      body: {
        id: 3,
        nombre: 'admin_limitado',
        activo: true,
        esAdmin: true,
        privilegios: [...lowPrivileges, 'POST /api/admin/roles/table'],
      },
    })
    assert.equal(selfGrant.status, 422)
    assert.equal(selfGrant.body.msg, 'Privilegio fuera de tu autoridad')
    const superiorCreate = await call(server.base, '/roles/crear', {
      token: lowToken,
      rol: '3',
      body: {
        nombre: 'rol_superior',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/admin/roles/table'],
      },
    })
    assert.equal(superiorCreate.status, 422)
    assert.equal(superiorCreate.body.msg, 'Privilegio fuera de tu autoridad')
    assert.equal(
      db.data.roles.some((role) => role.nombre === 'rol_superior'),
      false,
    )
    const selfRoles = await call(server.base, '/usuarios/asignar-roles', {
      token: lowToken,
      rol: '3',
      body: { id: 3, roles: [1] },
    })
    assert.equal(selfRoles.status, 422)
    assert.equal(selfRoles.body.msg, 'No puedes modificar tus propios roles')
    const superiorRole = await call(server.base, '/roles/actualizar', {
      token: lowToken,
      rol: '3',
      method: 'PUT',
      body: {
        id: 1,
        nombre: 'admin',
        activo: true,
        esAdmin: true,
        privilegios: adminRole.privilegios,
      },
    })
    assert.equal(superiorRole.status, 422)
    assert.equal(
      superiorRole.body.msg,
      'Rol superior fuera de tu autoridad',
    )
    const superiorDelete = await call(server.base, '/roles/eliminar', {
      token: lowToken,
      rol: '3',
      method: 'DELETE',
      body: { id: 1 },
    })
    assert.equal(superiorDelete.status, 422)
    assert.equal(
      superiorDelete.body.msg,
      'Rol superior fuera de tu autoridad',
    )
    assert.ok(db.data.roles.some((role) => role.id === 1))
    const protectedIdentity = await call(
      server.base,
      '/identidades/actualizar',
      {
        token: lowToken,
        rol: '3',
        method: 'PUT',
        body: {
          id: 1,
          usuarioId: 2,
          emisor: 'https://id.example.cl',
          sujeto: 'Sub-Alto',
          activo: true,
        },
      },
    )
    assert.equal(protectedIdentity.status, 422)
    assert.equal(
      protectedIdentity.body.msg,
      'Usuario con privilegios superiores',
    )
    assert.equal(db.data.identities[0].usuario_id, 1)
    const notEffective = await call(server.base, '/roles/crear', {
      token: nonAdminToken,
      rol: '4',
      body: {
        nombre: 'intento',
        activo: true,
        esAdmin: true,
        privilegios: ['POST /api/admin/roles/crear'],
      },
    })
    assert.equal(notEffective.status, 422)
    assert.equal(notEffective.body.msg, 'Autoridad insuficiente')
    assert.equal(
      db.data.roles.some((role) => role.nombre === 'intento'),
      false,
    )
    const authorized = await call(server.base, '/roles/crear', {
      token: adminToken,
      rol: '1',
      body: {
        nombre: 'delegado',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/table'],
      },
    })
    assert.equal(authorized.status, 201)
    const authorizedIdentity = await call(server.base, '/identidades/crear', {
      token: adminToken,
      rol: '1',
      body: {
        usuarioId: 2,
        emisor: 'https://id.example.cl',
        sujeto: 'sub-operador',
        activo: true,
      },
    })
    assert.equal(authorizedIdentity.status, 201)
    const delegatedOperation = await call(server.base, '/roles/crear', {
      token: lowToken,
      rol: '3',
      body: {
        nombre: 'delegado_limitado',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/admin/roles/crear'],
      },
    })
    assert.equal(delegatedOperation.status, 201)
    assert.ok(
      db.data.roles.some((role) => role.nombre === 'delegado_limitado'),
    )
  } finally {
    await server.close()
  }
})
test('C4 identidades externas distinguen mayúsculas y minúsculas', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const upper = await call(server.base, '/identidades/crear', {
      token: adminToken,
      rol: '1',
      body: {
        usuarioId: 2,
        emisor: 'https://id.example.cl/Emisor',
        sujeto: 'Sub-Case',
        activo: true,
      },
    })
    assert.equal(upper.status, 201)
    const lower = await call(server.base, '/identidades/crear', {
      token: adminToken,
      rol: '1',
      body: {
        usuarioId: 2,
        emisor: 'https://id.example.cl/Emisor',
        sujeto: 'sub-case',
        activo: true,
      },
    })
    assert.equal(lower.status, 201)
    const duplicate = await call(server.base, '/identidades/crear', {
      token: adminToken,
      rol: '1',
      body: {
        usuarioId: 2,
        emisor: 'https://id.example.cl/Emisor',
        sujeto: 'Sub-Case',
        activo: true,
      },
    })
    assert.equal(duplicate.status, 422)
    assert.equal(db.data.identities.length, 2)
  } finally {
    await server.close()
  }
})
test('C2 exige administrador efectivo con acceso OIDC vigente', async () => {
  const db = new FakeDb(seed())
  db.data.identities.push({
    id: 1,
    usuario_id: 1,
    emisor: 'https://id.example.cl',
    sujeto: 'sub-admin',
    activo: true,
  })
  db.data.nextId = { users: 3, roles: 3, identities: 2, items: 1 }
  const oidc = {
    redirectUri: 'http://localhost/callback',
    async createAuthorization() {
      throw Error('no usado')
    },
    async exchangeCallback() {
      throw Error('no usado')
    },
  }
  const app = appFactory(db, auth, 'http://localhost:4200', {
    mode: 'oidc',
    oidc,
    oidcIssuer: 'https://id.example.cl',
  })
  const server = await start(app)
  try {
    const deactivateIdentity = await call(
      server.base,
      '/identidades/actualizar',
      {
        token: adminToken,
        rol: '1',
        method: 'PUT',
        body: {
          id: 1,
          usuarioId: 1,
          emisor: 'https://id.example.cl',
          sujeto: 'sub-admin',
          activo: false,
        },
      },
    )
    assert.equal(deactivateIdentity.status, 422)
    assert.equal(
      deactivateIdentity.body.msg,
      'Debe quedar al menos un administrador efectivo activo',
    )
    assert.equal(db.data.identities[0].activo, true)
    const deleteIdentity = await call(
      server.base,
      '/identidades/eliminar',
      {
        token: adminToken,
        rol: '1',
        method: 'DELETE',
        body: { id: 1 },
      },
    )
    assert.equal(deleteIdentity.status, 422)
    assert.equal(db.data.identities.length, 1)
    const second = await call(server.base, '/usuarios/crear', {
      token: adminToken,
      rol: '1',
      body: {
        email: 'admin-oidc2@ejemplo.cl',
        nombre: 'Admin OIDC 2',
        password: 'ClaveSegura123',
        activo: true,
        roles: [1],
      },
    })
    assert.equal(second.status, 201)
    const secondIdentity = await call(
      server.base,
      '/identidades/crear',
      {
        token: adminToken,
        rol: '1',
        body: {
          usuarioId: second.body.data.id,
          emisor: 'https://id.example.cl',
          sujeto: 'sub-admin-2',
          activo: true,
        },
      },
    )
    assert.equal(secondIdentity.status, 201)
    const deactivated = await call(
      server.base,
      '/identidades/actualizar',
      {
        token: adminToken,
        rol: '1',
        method: 'PUT',
        body: {
          id: 1,
          usuarioId: 1,
          emisor: 'https://id.example.cl',
          sujeto: 'sub-admin',
          activo: false,
        },
      },
    )
    assert.equal(deactivated.status, 200)
    assert.equal(db.data.identities.find((i) => i.id === 1).activo, false)
  } finally {
    await server.close()
  }
})
test('C2 OIDC solo cuenta identidades del emisor confiable', async () => {
  const db = new FakeDb(seed())
  db.data.users.push({
    id: 3,
    email: 'admin-otro-emisor@ejemplo.cl',
    nombre: 'Admin Otro Emisor',
    password_hash: 'hash-sintetico',
    activo: true,
  })
  db.data.userRoles.push({ usuario_id: 3, rol_id: 1 })
  db.data.identities.push({
    id: 1,
    usuario_id: 1,
    emisor: 'https://id.example.cl',
    sujeto: 'sub-confiable',
    activo: true,
  })
  db.data.identities.push({
    id: 2,
    usuario_id: 3,
    emisor: 'https://otro-emisor.example',
    sujeto: 'sub-ajeno',
    activo: true,
  })
  db.data.nextId = { users: 4, roles: 3, identities: 3, items: 1 }
  const oidc = {
    redirectUri: 'http://localhost/callback',
    async createAuthorization() {
      throw Error('no usado')
    },
    async exchangeCallback() {
      throw Error('no usado')
    },
  }
  const app = appFactory(db, auth, 'http://localhost:4200', {
    mode: 'oidc',
    oidc,
    oidcIssuer: 'https://id.example.cl',
  })
  const server = await start(app)
  try {
    const rejected = await call(server.base, '/identidades/actualizar', {
      token: adminToken,
      rol: '1',
      method: 'PUT',
      body: {
        id: 1,
        usuarioId: 1,
        emisor: 'https://id.example.cl',
        sujeto: 'sub-confiable',
        activo: false,
      },
    })
    assert.equal(rejected.status, 422)
    assert.equal(
      rejected.body.msg,
      'Debe quedar al menos un administrador efectivo activo',
    )
    assert.equal(db.data.identities.find((i) => i.id === 1).activo, true)
    assert.equal(
      db.data.identities.find((i) => i.id === 2).emisor,
      'https://otro-emisor.example',
    )
    const trusted = await call(server.base, '/identidades/crear', {
      token: adminToken,
      rol: '1',
      body: {
        usuarioId: 3,
        emisor: 'https://id.example.cl',
        sujeto: 'sub-confiable-2',
        activo: true,
      },
    })
    assert.equal(trusted.status, 201)
    const allowed = await call(server.base, '/identidades/actualizar', {
      token: adminToken,
      rol: '1',
      method: 'PUT',
      body: {
        id: 1,
        usuarioId: 1,
        emisor: 'https://id.example.cl',
        sujeto: 'sub-confiable',
        activo: false,
      },
    })
    assert.equal(allowed.status, 200)
    assert.equal(db.data.identities.find((i) => i.id === 1).activo, false)
  } finally {
    await server.close()
  }
})
test('C2 serializa operaciones concurrentes y conserva un administrador', async () => {
  const db = new FakeDb(seed())
  const secondToken = await tokenFor('2', [
    { id: '3', privilegios: adminRole.privilegios },
  ])
  db.data.roles.push({
    id: 3,
    nombre: 'admin2',
    activo: true,
    esAdmin: true,
    privilegios: [...adminRole.privilegios],
  })
  db.data.userRoles = db.data.userRoles.filter(
    (row) => !(row.usuario_id === 2 && row.rol_id === 2),
  )
  db.data.userRoles.push({ usuario_id: 2, rol_id: 3 })
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const [first, second] = await Promise.all([
      call(server.base, '/usuarios/actualizar', {
        token: adminToken,
        rol: '1',
        method: 'PUT',
        body: {
          id: 2,
          email: 'operador@ejemplo.cl',
          nombre: 'Operador',
          activo: false,
        },
      }),
      call(server.base, '/usuarios/actualizar', {
        token: secondToken,
        rol: '3',
        method: 'PUT',
        body: {
          id: 1,
          email: 'admin@ejemplo.cl',
          nombre: 'Admin',
          activo: false,
        },
      }),
    ])
    assert.deepEqual(
      [first.status, second.status].sort((a, b) => a - b),
      [200, 422],
    )
    const activeAdmins = db.data.users.filter((user) =>
      db.isEffectiveAdmin(user.id, 'local'),
    )
    assert.equal(activeAdmins.length, 1)
  } finally {
    await server.close()
  }
})
test('auditoría consistente, sin secretos y rollback ante fallo', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const created = await call(server.base, '/roles/crear', {
      token: adminToken,
      rol: '1',
      body: {
        nombre: 'soporte',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/table'],
      },
    })
    assert.equal(created.status, 201)
    const createdId = created.body.data.id
    const audit = db.data.audit.at(-1)
    assert.equal(audit.accion, 'admin.rol.crear')
    assert.equal(audit.resultado, 'ok')
    assert.equal(audit.actor_id, 1)
    assert.equal(audit.rol_id, 1)
    assert.equal(audit.referencia, String(createdId))
    const before = db.data.roles.length
    const failedCreate = await call(server.base, '/roles/crear', {
      token: adminToken,
      rol: '1',
      body: {
        nombre: 'soporte',
        activo: true,
        esAdmin: false,
        privilegios: [],
      },
    })
    assert.equal(failedCreate.status, 422)
    assert.equal(db.data.roles.length, before)
    assert.equal(db.data.audit.at(-1).resultado, 'rejected')
    db.fail['app.auditoria_registrar'] = Error('auditoria caida')
    const rolled = await call(server.base, '/roles/crear', {
      token: adminToken,
      rol: '1',
      body: {
        nombre: 'sin-auditoria',
        activo: true,
        esAdmin: false,
        privilegios: [],
      },
    })
    assert.equal(rolled.status, 500)
    assert.match(rolled.body.msg, /^Error interno /)
    assert.ok(!JSON.stringify(rolled.body).includes('auditoria caida'))
    assert.equal(
      db.data.roles.some((role) => role.nombre === 'sin-auditoria'),
      false,
    )
    assert.equal(db.data.roles.length, before)
  } finally {
    await server.close()
  }
})
