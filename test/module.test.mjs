import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import express from 'express'

const root = fileURLToPath(new URL('..', import.meta.url))
const itemsFiles = [
  'src/routes/items.router.ts',
  'src/controllers/items.controller.ts',
  'src/validators/items.ts',
  'sql/items.sql',
]
const generatedFiles = [
  'src/routes/index.ts',
  'src/routes/clientes.router.ts',
  'src/controllers/clientes.controller.ts',
  'src/validators/clientes.ts',
  'sql/clientes.sql',
]
const snapshot = (base, files) =>
  Object.fromEntries(
    files.map((file) => {
      const path = join(base, file)
      return [file, existsSync(path) ? readFileSync(path, 'utf8') : null]
    }),
  )
function runGenerator(cwd, name) {
  return spawnSync(process.execPath, [join(root, 'scripts/module.mjs'), name], {
    cwd,
    encoding: 'utf8',
  })
}
function prepareIsolated(base) {
  cpSync(join(root, 'src'), join(base, 'src'), { recursive: true })
  cpSync(join(root, 'sql'), join(base, 'sql'), { recursive: true })
  cpSync(join(root, 'scripts', 'template'), join(base, 'scripts', 'template'), {
    recursive: true,
  })
  copyFileSync(join(root, 'package.json'), join(base, 'package.json'))
  for (const file of [
    'src/controllers/clientes.controller.ts',
    'src/validators/clientes.ts',
    'src/routes/clientes.router.ts',
    'sql/clientes.sql',
  ])
    rmSync(join(base, file), { force: true })
  const registryPath = join(base, 'src/routes/index.ts')
  const registry = readFileSync(registryPath, 'utf8')
    .replace(/^import \{clientesRouter\} from '\.\/clientes\.router\.ts'\r?\n/m, '')
    .replace(/^\s*clientes:clientesRouter,\r?\n/m, '')
  writeFileSync(registryPath, registry)
}
test('generador de módulos en copia aislada', async (t) => {
  const beforeRoot = snapshot(root, [
    ...itemsFiles,
    'src/routes/index.ts',
    ...generatedFiles,
  ])
  mkdirSync(join(root, 'tmp'), { recursive: true })
  const temp = mkdtempSync(join(root, 'tmp', 'module-'))
  const relativeTemp = relative(root, temp)
  assert.ok(relativeTemp && !relativeTemp.startsWith('..'))
  assert.ok(!isAbsolute(relativeTemp))
  assert.equal(relativeTemp.split(sep)[0], 'tmp')
  try {
    prepareIsolated(temp)
    const generated = runGenerator(temp, 'clientes')
    assert.equal(generated.status, 0, generated.stderr)
    assert.match(generated.stdout, /Módulo \/api\/clientes registrado/)

    await t.test('registro único y conservación de items', async () => {
      const registry = readFileSync(
        join(temp, 'src/routes/index.ts'),
        'utf8',
      )
      assert.equal((registry.match(/clientesRouter/g) ?? []).length, 2)
      assert.equal(
        (registry.match(/clientes\s*:\s*clientesRouter/g) ?? []).length,
        1,
      )
      assert.match(registry, /import \{clientesRouter\} from '\.\/clientes\.router\.ts'/)
      assert.match(
        registry,
        /import \{ itemsRouter \} from '\.\/items\.router\.ts'/,
      )
      assert.match(registry, /items: itemsRouter,/)
      for (const file of itemsFiles)
        assert.equal(
          readFileSync(join(temp, file), 'utf8'),
          readFileSync(join(root, file), 'utf8'),
        )
      const { modules } = await import(
        pathToFileURL(join(temp, 'src/routes/index.ts')).href
      )
      const names = Object.keys(modules)
      assert.equal(names.filter((name) => name === 'clientes').length, 1)
      assert.ok(names.includes('items'))
    })

    await t.test('cinco rutas generadas por SP sin catálogo', async () => {
      const { modules } = await import(
        pathToFileURL(join(temp, 'src/routes/index.ts')).href
      )
      const calls = []
      const db = {
        readSets: async (sp, params) => {
          calls.push([sp, params])
          if (sp === 'app.clientes_listar')
            return [[{ id: 2, nombre: 'Cardo' }], [{ totalRows: 5 }]]
          if (sp === 'app.clientes_crear')
            return [[{ id: 7, nombre: params.nombre }]]
          if (sp === 'app.clientes_actualizar')
            return [[{ id: params.id, nombre: params.nombre }]]
          return [[{ id: params.id, nombre: 'Cliente Uno' }]]
        },
      }
      const app = express()
      app.use(express.json())
      app.use('/api/clientes', (_, res, next) => {
        res.locals.usuario = { sub: 'tester' }
        res.locals.rol = '1'
        next()
      })
      app.use('/api/clientes', modules.clientes(db))
      const server = app.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const base =
        'http://127.0.0.1:' + server.address().port + '/api/clientes'
      try {
        const request = async (path, method, body) => {
          const response = await fetch(base + path, {
            method,
            headers: { 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
          return { status: response.status, body: await response.json() }
        }

        let response = await request(
          '/table?filter=cardo&sortColumn=nombre&sortDirection=desc&pageIndex=1&pageSize=2',
          'POST',
          {},
        )
        assert.equal(response.status, 200)
        assert.deepEqual(calls.at(-1), [
          'app.clientes_listar',
          {
            filter: 'cardo',
            sortColumn: 'nombre',
            sortDirection: 'desc',
            pageIndex: 1,
            pageSize: 2,
          },
        ])
        assert.deepEqual(response.body.data, [{ id: 2, nombre: 'Cardo' }])
        assert.equal(response.body.totalRows, 5)

        response = await request('/crear', 'POST', {
          nombre: '  Cliente Uno  ',
        })
        assert.equal(response.status, 201)
        assert.deepEqual(calls.at(-1), [
          'app.clientes_crear',
          { nombre: 'Cliente Uno' },
        ])
        assert.deepEqual(response.body.data, { id: 7, nombre: 'Cliente Uno' })

        response = await request('/obtener', 'POST', { id: 7 })
        assert.equal(response.status, 200)
        assert.deepEqual(calls.at(-1), ['app.clientes_obtener', { id: 7 }])
        assert.equal(response.body.data.id, 7)

        response = await request('/actualizar', 'PUT', {
          id: 7,
          nombre: 'Cliente Dos',
        })
        assert.equal(response.status, 200)
        assert.deepEqual(calls.at(-1), [
          'app.clientes_actualizar',
          { id: 7, nombre: 'Cliente Dos' },
        ])
        assert.deepEqual(response.body.data, { id: 7, nombre: 'Cliente Dos' })

        response = await request('/eliminar', 'DELETE', { id: 7 })
        assert.equal(response.status, 200)
        assert.deepEqual(calls.at(-1), [
          'app.clientes_eliminar',
          { id: 7 },
        ])
        assert.equal(response.body.data.id, 7)
        assert.equal(calls.length, 5)

        const wrong = await fetch(base + '/eliminar', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: 7 }),
        })
        assert.equal(wrong.status, 404)
        assert.equal(calls.length, 5)
      } finally {
        await new Promise((resolve) => server.close(resolve))
      }
    })

    await t.test('SQL generado con cinco SP sin items ni renombrar', () => {
      // Verificación estructural del SQL generado; no ejecuta SQL Server.
      const script = readFileSync(join(temp, 'sql/clientes.sql'), 'utf8')
      const procedures = [
        ...script.matchAll(/CREATE OR ALTER PROCEDURE\s+(\S+)/g),
      ].map((match) => match[1])
      assert.deepEqual(procedures, [
        'app.clientes_listar',
        'app.clientes_crear',
        'app.clientes_obtener',
        'app.clientes_actualizar',
        'app.clientes_eliminar',
      ])
      assert.doesNotMatch(script, /items/i)
      assert.doesNotMatch(script, /renombrar/i)
    })

    await t.test('repetición rechazada sin sobrescribir archivos', () => {
      const before = snapshot(temp, generatedFiles)
      const repeated = runGenerator(temp, 'clientes')
      assert.notEqual(repeated.status, 0)
      assert.match(repeated.stderr, /Revisar registro o módulo duplicado/)
      assert.deepEqual(snapshot(temp, generatedFiles), before)
    })

    await t.test('raíz real intacta', () => {
      assert.deepEqual(
        snapshot(root, [...itemsFiles, 'src/routes/index.ts', ...generatedFiles]),
        beforeRoot,
      )
    })
  } finally {
    if (temp !== root && temp.startsWith(join(root, 'tmp') + sep))
      rmSync(temp, { recursive: true, force: true })
  }
})
