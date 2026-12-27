import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateModule } from '../scripts/lib/generator.mjs'
import { appFactory } from '../src/app.ts'
import { modules } from '../src/routes/index.ts'
const root = fileURLToPath(new URL('..', import.meta.url))
function prepare(base) {
  cpSync(join(root, 'src'), join(base, 'src'), { recursive: true })
  cpSync(join(root, 'sql'), join(base, 'sql'), { recursive: true })
  cpSync(join(root, 'scripts', 'template'), join(base, 'scripts', 'template'), {
    recursive: true,
  })
  copyFileSync(join(root, 'package.json'), join(base, 'package.json'))
  const registryPath = join(base, 'src/routes/index.ts')
  const registry = readFileSync(registryPath, 'utf8')
    .replace(/^import \{(clientes|demo)Router\} from '\.\/\1\.router\.ts'\r?\n/gm, '')
    .replace(/^\s*(clientes|demo):(clientes|demo)Router,\r?\n/gm, '')
  writeFileSync(registryPath, registry)
}
function withIsolated(fn) {
  mkdirSync(join(root, 'tmp'), { recursive: true })
  const temp = mkdtempSync(join(root, 'tmp', 'generator-'))
  const rel = relative(root, temp)
  assert.equal(rel.split(sep)[0], 'tmp')
  try {
    prepare(temp)
    return fn(temp)
  } finally {
    if (temp.startsWith(join(root, 'tmp') + sep))
      rmSync(temp, { recursive: true, force: true })
  }
}
function run(cwd, name) {
  return spawnSync(process.execPath, [join(root, 'scripts/module.mjs'), name], {
    cwd,
    encoding: 'utf8',
  })
}
function generated(temp, name) {
  return [
    'src/controllers/' + name + '.controller.ts',
    'src/validators/' + name + '.ts',
    'src/routes/' + name + '.router.ts',
    'sql/' + name + '.sql',
  ]
}
test('generador rechaza nombres inválidos sin tocar archivos', () => {
  withIsolated((temp) => {
    const registry = join(temp, 'src/routes/index.ts')
    const before = readFileSync(registry, 'utf8')
    const filesBefore = readdirSync(join(temp, 'src/controllers')).sort()
    for (const name of [
      'Clientes',
      'table',
      'index',
      'x',
      'mal-nombre',
      '123abc',
      'a'.repeat(60),
      'auth',
      'admin',
      'usuarios',
      'roles',
      'privilegios',
      'identidades_externas',
      'oidc_intentos',
      'auditoria',
      'migraciones',
      'eventos',
    ]) {
      const result = run(temp, name)
      assert.notEqual(result.status, 0, name)
      assert.equal(readFileSync(registry, 'utf8'), before)
      assert.deepEqual(readdirSync(join(temp, 'src/controllers')).sort(), filesBefore)
    }
  })
})
test('generador publica permisos documentados sin concederlos', () => {
  withIsolated((temp) => {
    const result = run(temp, 'demo')
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Privilegios requeridos \(no concedidos automáticamente\)/)
    assert.match(result.stdout, /POST \/api\/demo\/table/)
    const sql = readFileSync(join(temp, 'sql/demo.sql'), 'utf8')
    assert.match(sql, /POST \/api\/demo\/table/)
    assert.match(sql, /DELETE \/api\/demo\/eliminar/)
    assert.doesNotMatch(sql, /\bGRANT\b/i)
    assert.doesNotMatch(sql, /items/i)
    assert.equal(
      (sql.match(/CREATE OR ALTER PROCEDURE/g) ?? []).length,
      5,
    )
    const registry = readFileSync(join(temp, 'src/routes/index.ts'), 'utf8')
    assert.equal((registry.match(/demo:\s*demoRouter/g) ?? []).length, 1)
    for (const file of generated(temp, 'demo'))
      assert.ok(existsSync(join(temp, file)), file)
  })
})
test('fallo del generador no deja archivos ni registro parcial', () => {
  withIsolated((temp) => {
    rmSync(join(temp, 'sql'), { recursive: true, force: true })
    const registry = join(temp, 'src/routes/index.ts')
    const before = readFileSync(registry, 'utf8')
    const result = run(temp, 'demo')
    assert.notEqual(result.status, 0)
    assert.equal(readFileSync(registry, 'utf8'), before)
    for (const file of generated(temp, 'demo'))
      assert.equal(existsSync(join(temp, file)), false, file)
  })
})
test('fallo al reemplazar el registro restaura archivos y no deja temporales', () => {
  withIsolated((temp) => {
    const registry = join(temp, 'src/routes/index.ts')
    const before = readFileSync(registry, 'utf8')
    const failingFs = {
      existsSync,
      readFileSync,
      readdirSync,
      writeFileSync,
      unlinkSync,
      renameSync(from, to) {
        if (String(to).endsWith('index.ts')) throw Error('fallo rename registro')
        return renameSync(from, to)
      },
    }
    assert.throws(
      () => generateModule('demo', { cwd: temp, fs: failingFs }),
      /fallo rename registro/,
    )
    assert.equal(readFileSync(registry, 'utf8'), before)
    for (const file of generated(temp, 'demo'))
      assert.equal(existsSync(join(temp, file)), false, file)
    assert.deepEqual(
      readdirSync(join(temp, 'src/routes')).filter((file) =>
        file.includes('.tmp-'),
      ),
      [],
    )
  })
})
test('colisión con tabla de infraestructura se rechaza antes de escribir', () => {
  withIsolated((temp) => {
    const registry = join(temp, 'src/routes/index.ts')
    const before = readFileSync(registry, 'utf8')
    const result = run(temp, 'usuarios')
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Nombre reservado/)
    assert.equal(readFileSync(registry, 'utf8'), before)
    assert.equal(existsSync(join(temp, 'src/controllers/usuarios.controller.ts')), false)
  })
})
test('appFactory rechaza módulos reservados auth y admin', () => {
  const auth = { issuer: 'x', audience: 'y', secret: 'z'.repeat(32) }
  for (const name of ['auth', 'admin']) {
    modules[name] = () => {}
    try {
      assert.throws(
        () => appFactory({}, auth, undefined),
        /Módulo reservado/,
      )
    } finally {
      delete modules[name]
    }
  }
})
test('el template SQL permanece alineado con items', () => {
  const template = readFileSync(
    join(root, 'scripts/template/sql/items.sql'),
    'utf8',
  )
  const items = readFileSync(join(root, 'sql/items.sql'), 'utf8')
  const procedures = (text) =>
    [...text.matchAll(/CREATE OR ALTER PROCEDURE\s+(\S+)/g)].map(
      (match) => match[1],
    )
  assert.deepEqual(procedures(template), [
    'app.items_listar',
    'app.items_crear',
    'app.items_obtener',
    'app.items_actualizar',
    'app.items_eliminar',
  ])
  assert.deepEqual(procedures(items), [
    ...procedures(template),
    'app.items_renombrar',
  ])
  assert.doesNotMatch(template, /renombrar/i)
  for (const text of [template, items]) {
    assert.match(text, /POST \/api\/items\/table/)
    assert.match(text, /DELETE \/api\/items\/eliminar/)
  }
})
