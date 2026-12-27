import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checksum, migrate } from '../scripts/lib/migrator.mjs'
import { ADMIN_PRIVILEGES } from '../scripts/lib/admin-privileges.mjs'
const root = fileURLToPath(new URL('..', import.meta.url))
test('planificador ordena, omite, detecta cambios y falla sin aplicar', async () => {
  assert.equal(checksum('a\r\nb'), checksum('a\nb'))
  assert.notEqual(checksum('a'), checksum('b'))
  const appliedCalls = []
  const applied = new Map()
  const results = await migrate({
    files: ['002.sql', '001.sql'],
    read: async (file) => 'SELECT ' + file,
    applied,
    apply: async (file, content, sum) => {
      appliedCalls.push([file, checksum(content), sum])
      applied.set(file, sum)
    },
  })
  assert.deepEqual(
    results.map((item) => [item.file, item.action]),
    [
      ['001.sql', 'applied'],
      ['002.sql', 'applied'],
    ],
  )
  assert.deepEqual(appliedCalls.map((item) => item[0]), ['001.sql', '002.sql'])
  const skipped = []
  const repeated = await migrate({
    files: ['001.sql', '002.sql'],
    read: async (file) => 'SELECT ' + file,
    applied,
    apply: async () => skipped.push('aplicada'),
  })
  assert.equal(skipped.length, 0)
  assert.ok(repeated.every((item) => item.action === 'skipped'))
  await assert.rejects(
    migrate({
      files: ['001.sql', '002.sql'],
      read: async (file) => (file === '002.sql' ? 'cambiada' : 'SELECT ' + file),
      applied,
      apply: async () => skipped.push('aplicada'),
    }),
    /Migración modificada: 002\.sql/,
  )
  assert.equal(skipped.length, 0)
  await assert.rejects(
    migrate({
      files: ['002.sql'],
      read: async () => 'SELECT',
      applied,
      apply: async () => {},
    }),
    /Migración aplicada ausente: 001\.sql/,
  )
  await assert.rejects(
    migrate({
      files: ['001.sql', '001.sql'],
      read: async () => 'SELECT',
      applied: new Map(),
      apply: async () => {},
    }),
    /Migraciones duplicadas/,
  )
  const zeroCalls = []
  await assert.rejects(
    migrate({
      files: ['001.sql', '002.sql'],
      read: async (file) =>
        file === '001.sql' ? 'SELECT 1' : 'SELECT 2 modificado',
      applied: new Map([['002.sql', checksum('SELECT 2')]]),
      apply: async (...args) => zeroCalls.push(args),
    }),
    /Migración modificada: 002\.sql/,
  )
  assert.equal(zeroCalls.length, 0)
  const failureApplied = []
  await assert.rejects(
    migrate({
      files: ['001.sql', '002.sql'],
      read: async (file) => 'SELECT ' + file,
      applied: new Map(),
      apply: async (file, content, sum) => {
        if (file === '002.sql') throw Error('fallo controlado')
        failureApplied.push([file, sum])
      },
    }),
    /fallo controlado/,
  )
  assert.equal(failureApplied.length, 1)
})
test('scripts SQL versionados, seguros y con SPs esperados', () => {
  const files = readdirSync(join(root, 'sql')).filter((file) => file.endsWith('.sql')).sort()
  for (const expected of [
    '000.sql',
    '001_log.sql',
    '010_auth.sql',
    '020_audit.sql',
    '030_admin.sql',
    'items.sql',
  ])
    assert.ok(files.includes(expected), expected)
  const all = files.map((file) => readFileSync(join(root, 'sql', file), 'utf8')).join('\n')
  assert.doesNotMatch(all, /^\s*DROP\s+TABLE/im)
  assert.doesNotMatch(all, /^\s*TRUNCATE\s+TABLE/im)
  assert.doesNotMatch(all, /\bGRANT\b/i)
  const auth = readFileSync(join(root, 'sql', '010_auth.sql'), 'utf8')
  for (const sp of [
    'app.auth_usuario_por_email',
    'app.auth_identidad_externa',
    'app.auth_roles_usuario',
    'app.auth_oidc_iniciar',
    'app.auth_oidc_consumir',
    'app.auth_oidc_crear_intercambio',
    'app.auth_oidc_consumir_intercambio',
    'app.ops_restablecer_password',
  ])
    assert.match(auth, new RegExp('PROCEDURE\\s+' + sp.replace('.', '\\.'), 'i'))
  const audit = readFileSync(join(root, 'sql', '020_audit.sql'), 'utf8')
  assert.match(audit, /CREATE TABLE app\.auditoria/i)
  assert.match(audit, /actor_id int NULL/i)
  assert.match(audit, /rol_id int NULL/i)
  assert.match(audit, /PROCEDURE app\.auditoria_registrar/i)
  const admin = readFileSync(join(root, 'sql', '030_admin.sql'), 'utf8')
  for (const sp of [
    'app.admin_usuarios_listar',
    'app.admin_usuarios_obtener',
    'app.admin_usuario_crear',
    'app.admin_usuario_actualizar',
    'app.admin_usuario_eliminar',
    'app.admin_usuario_asignar_roles',
    'app.admin_roles_listar',
    'app.admin_roles_obtener',
    'app.admin_rol_crear',
    'app.admin_rol_actualizar',
    'app.admin_rol_eliminar',
    'app.admin_identidades_listar',
    'app.admin_identidades_obtener',
    'app.admin_identidad_crear',
    'app.admin_identidad_actualizar',
    'app.admin_identidad_eliminar',
    'app.ops_bootstrap_admin',
  ])
    assert.match(admin, new RegExp('PROCEDURE\\s+' + sp.replace('.', '\\.'), 'i'))
  assert.ok((admin.match(/sp_getapplock/g) ?? []).length >= 10)
  assert.match(admin, /Debe quedar al menos un administrador efectivo activo/)
  assert.match(admin, /fn_admin_efectivo/)
  assert.match(admin, /fn_admin_recuperacion_completa/)
  assert.match(admin, /fn_privilegios_subconjunto/)
  assert.match(admin, /fn_roles_json_subconjunto/)
  assert.match(admin, /PROCEDURE app\.ops_asignar_identidad/i)
  assert.match(admin, /@oidc_issuer nvarchar\(500\)/)
  assert.match(admin, /Latin1_General_100_BIN2/)
  assert.match(auth, /browser_hash nvarchar\(64\) NOT NULL/)
  assert.match(auth, /Latin1_General_100_BIN2/)
  assert.match(auth, /PROCEDURE app\.auth_oidc_consumir/i)
})
test('paridad exacta entre ADMIN_PRIVILEGES y la regla SQL de recuperación', () => {
  const admin = readFileSync(join(root, 'sql', '030_admin.sql'), 'utf8')
  const block = admin.match(
    /-- ADMIN_PRIVILEGES_REQUIRED_BEGIN([\s\S]*?)-- ADMIN_PRIVILEGES_REQUIRED_END/,
  )
  assert.ok(block)
  const listed = [...block[1].matchAll(/N'([^']+)'/g)].map(
    (match) => match[1],
  )
  assert.equal(new Set(listed).size, ADMIN_PRIVILEGES.length)
  assert.deepEqual([...listed].sort(), [...ADMIN_PRIVILEGES].sort())
  assert.equal(new Set(ADMIN_PRIVILEGES).size, ADMIN_PRIVILEGES.length)
  assert.ok(
    block[1].includes('< ' + ADMIN_PRIVILEGES.length),
    'la regla SQL debe exigir el conjunto completo',
  )
})
test('migración de copia aislada sin borrar datos existentes', async () => {
  mkdirSync(join(root, 'tmp'), { recursive: true })
  const temp = mkdtempSync(join(root, 'tmp', 'migrations-'))
  const rel = relative(root, temp)
  assert.equal(rel.split(sep)[0], 'tmp')
  try {
    cpSync(join(root, 'sql'), join(temp, 'sql'), { recursive: true })
    const files = readdirSync(join(temp, 'sql'))
      .filter((file) => file.endsWith('.sql'))
      .sort()
    const applied = new Map()
    const order = []
    await migrate({
      files,
      read: async (file) => readFileSync(join(temp, 'sql', file), 'utf8'),
      applied,
      apply: async (file, content, sum) => {
        order.push(file)
        applied.set(file, sum)
      },
    })
    assert.deepEqual(order, files)
    assert.equal(applied.size, files.length)
    const rerun = await migrate({
      files,
      read: async (file) => readFileSync(join(temp, 'sql', file), 'utf8'),
      applied,
      apply: async () => assert.fail('no debe reaplicar'),
    })
    assert.ok(rerun.every((item) => item.action === 'skipped'))
    const target = join(temp, 'sql', '000.sql')
    writeFileSync(target, readFileSync(target, 'utf8') + '\n-- cambio\n')
    await assert.rejects(
      migrate({
        files,
        read: async (file) => readFileSync(join(temp, 'sql', file), 'utf8'),
        applied,
        apply: async () => assert.fail('no debe reaplicar'),
      }),
      /Migración modificada: 000\.sql/,
    )
  } finally {
    if (temp.startsWith(join(root, 'tmp') + sep))
      rmSync(temp, { recursive: true, force: true })
  }
})
