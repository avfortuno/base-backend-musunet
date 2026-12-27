import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
function sqlFiles() {
  const files = []
  for (const dir of ['sql', 'scripts/template/sql']) {
    let names = []
    try {
      names = readdirSync(join(root, dir))
    } catch {
      continue
    }
    for (const name of names)
      if (name.endsWith('.sql')) files.push(join(dir, name))
  }
  return files
}
function parenContent(text, open) {
  let depth = 0
  for (let index = open; index < text.length; index++) {
    if (text[index] === '(') depth++
    else if (text[index] === ')') {
      depth--
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  throw Error('Firma SQL sin paréntesis balanceados')
}
function parseDefinitions(sql) {
  const definitions = []
  for (const batch of sql.split(/^\s*GO\s*$/gim)) {
    const header =
      /CREATE\s+OR\s+ALTER\s+(PROCEDURE|PROC|FUNCTION)\s+([A-Za-z0-9_.]+)/i.exec(
        batch,
      )
    if (!header) continue
    const kind =
      header[1].toUpperCase() === 'FUNCTION' ? 'FUNCTION' : 'PROCEDURE'
    const name = header[2]
    const rest = batch.slice(header.index + header[0].length)
    let signature = ''
    if (kind === 'FUNCTION') {
      const open = rest.indexOf('(')
      if (open >= 0) signature = parenContent(rest, open)
    } else {
      const as = rest.search(/\bAS\b/i)
      if (as >= 0) signature = rest.slice(0, as)
    }
    const params = [
      ...signature.matchAll(/@([A-Za-z_][A-Za-z0-9_]*)/g),
    ].map((match) => match[1].toLowerCase())
    definitions.push({ kind, name: name.toLowerCase(), params })
  }
  return definitions
}
function duplicateParameters(sql) {
  const duplicates = []
  for (const definition of parseDefinitions(sql)) {
    const seen = new Set()
    for (const param of definition.params) {
      if (seen.has(param))
        duplicates.push({ name: definition.name, param })
      seen.add(param)
    }
  }
  return duplicates
}
test('detector SQL encuentra parámetros duplicados en firmas sintéticas', () => {
  const broken = `CREATE OR ALTER FUNCTION app.fn_x
 (@a int, @b nvarchar(500), @b nvarchar(500))
RETURNS bit
AS
BEGIN
 RETURN 1
END;
GO
CREATE OR ALTER PROCEDURE app.proc_x
 @id int, @a int, @a int OUTPUT
AS
BEGIN
 SET NOCOUNT ON
END;
GO`
  assert.deepEqual(
    duplicateParameters(broken).map((item) => item.name + ':' + item.param),
    ['app.fn_x:b', 'app.proc_x:a'],
  )
  const valid = `CREATE OR ALTER PROCEDURE app.ok
 @a int, @b nvarchar(500)
AS
BEGIN
 SET NOCOUNT ON
END;
GO`
  assert.deepEqual(duplicateParameters(valid), [])
})
test('ninguna firma SQL del proyecto repite nombres de parámetros', () => {
  for (const file of sqlFiles()) {
    const duplicates = duplicateParameters(readFileSync(join(root, file), 'utf8'))
    assert.deepEqual(duplicates, [], file)
  }
  const admin = readFileSync(join(root, 'sql', '030_admin.sql'), 'utf8')
  const functions = parseDefinitions(admin)
    .filter((item) => item.kind === 'FUNCTION')
    .map((item) => [item.name, item.params.length])
  assert.deepEqual(
    Object.fromEntries(functions),
    {
      'app.fn_admin_recuperacion_completa': 1,
      'app.fn_admin_efectivo': 4,
      'app.fn_admin_efectivo_existe': 2,
      'app.fn_rol_subconjunto': 2,
      'app.fn_privilegios_subconjunto': 2,
      'app.fn_usuario_subconjunto': 2,
      'app.fn_roles_json_subconjunto': 2,
    },
  )
})
test('las llamadas a funciones SQL corresponden a la aridad declarada', () => {
  const definitions = new Map()
  for (const file of sqlFiles()) {
    for (const definition of parseDefinitions(
      readFileSync(join(root, file), 'utf8'),
    ))
      if (definition.kind === 'FUNCTION')
        definitions.set(definition.name, definition.params.length)
  }
  for (const file of sqlFiles()) {
    const sql = readFileSync(join(root, file), 'utf8')
    for (const batch of sql.split(/^\s*GO\s*$/gim)) {
      if (/CREATE\s+OR\s+ALTER\s+FUNCTION/i.test(batch)) continue
      for (const call of batch.matchAll(/app\.(fn_[a-z0-9_]+)\s*\(([^()]*)\)/gi)) {
        const name = 'app.' + call[1].toLowerCase()
        assert.ok(definitions.has(name), `${file}: función no declarada ${name}`)
        const args = call[2].trim()
        const count = args
          ? args.split(',').map((arg) => arg.trim()).length
          : 0
        assert.equal(
          count,
          definitions.get(name),
          `${file}: aridad incorrecta en ${name}`,
        )
      }
    }
  }
})
