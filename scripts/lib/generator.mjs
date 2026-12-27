import * as nodeFs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
export const RESERVED_NAMES = new Set([
  'table',
  'index',
  'action',
  'constructor',
  'auth',
  'admin',
  'items',
  'usuarios',
  'roles',
  'privilegios',
  'rol_privilegios',
  'usuario_roles',
  'identidades_externas',
  'oidc_intentos',
  'oidc_intercambios',
  'eventos',
  'migraciones',
  'auditoria',
])
export const MODULE_FILES = [
  'src/controllers/items.controller.ts',
  'src/validators/items.ts',
  'src/routes/items.router.ts',
  'sql/items.sql',
]
export const MODULE_PRIVILEGES = [
  'POST table',
  'POST crear',
  'POST obtener',
  'PUT actualizar',
  'DELETE eliminar',
]
export function validateModuleName(name) {
  if (!name || !/^[a-z][a-z0-9_]{1,47}$/.test(name))
    throw Error('Usa un nombre en minúsculas, por ejemplo clientes')
  if (RESERVED_NAMES.has(name))
    throw Error('Nombre reservado para la infraestructura: ' + name)
}
function tableCollision(name, cwd, fs) {
  const sqlDir = join(cwd, 'sql')
  if (!fs.existsSync(sqlDir)) return false
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    '(?:CREATE\\s+TABLE|ALTER\\s+TABLE|OBJECT_ID\\(\\s*N\\x27)\\s*app\\.(?:\\[' +
      escaped +
      '\\]|' +
      escaped +
      ')(?![A-Za-z0-9_])',
    'i',
  )
  for (const file of fs.readdirSync(sqlDir)) {
    if (!file.endsWith('.sql')) continue
    if (pattern.test(fs.readFileSync(join(sqlDir, file), 'utf8'))) return true
  }
  return false
}
export function generateModule(name, options = {}) {
  const cwd = options.cwd ?? process.cwd()
  const fs = options.fs ?? nodeFs
  validateModuleName(name)
  const title = name[0].toUpperCase() + name.slice(1)
  const registry = 'src/routes/index.ts'
  const registryPath = join(cwd, registry)
  const source = fs.readFileSync(registryPath, 'utf8')
  const marker = 'export const modules = {'
  if (
    !source.includes(marker) ||
    source.includes('import {' + name + 'Router}')
  )
    throw Error('Revisar registro o módulo duplicado')
  if (tableCollision(name, cwd, fs))
    throw Error('Colisión con tabla existente: app.' + name)
  const output = MODULE_FILES.map((file) => {
    const path = file.replace('items', name)
    if (fs.existsSync(join(cwd, path))) throw Error('Ya existe ' + path)
    let content = fs
      .readFileSync(join(cwd, 'scripts/template/' + file), 'utf8')
      .replaceAll('ItemsController', title + 'Controller')
    if (file.endsWith('.sql'))
      content = content
        .replaceAll('app.items_', 'app.' + name + '_')
        .replace(/app\.items\b/g, 'app.[' + name + ']')
        .replaceAll('/api/items', '/api/' + name)
    else content = content.replaceAll('items', name)
    return [path, content]
  })
  const registryContent =
    'import {' +
    name +
    "Router} from './" +
    name +
    ".router.ts'\n" +
    source.replace(marker, marker + '\n  ' + name + ':' + name + 'Router,')
  const created = []
  let tempRegistry
  try {
    for (const [file, content] of output) {
      fs.writeFileSync(join(cwd, file), content, { flag: 'wx' })
      created.push(file)
    }
    tempRegistry = registryPath + '.tmp-' + randomUUID()
    fs.writeFileSync(tempRegistry, registryContent, { flag: 'wx' })
    fs.renameSync(tempRegistry, registryPath)
    tempRegistry = undefined
  } catch (error) {
    for (const file of created) {
      try {
        fs.unlinkSync(join(cwd, file))
      } catch {}
    }
    if (tempRegistry) {
      try {
        fs.unlinkSync(tempRegistry)
      } catch {}
    }
    throw error
  }
  return {
    files: output.map(([file]) => file),
    privileges: MODULE_PRIVILEGES.map((entry) =>
      entry.replace(' ', ' /api/' + name + '/'),
    ),
  }
}
