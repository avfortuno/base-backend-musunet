import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const name = process.argv[2]
if (
  !name ||
  !/^[a-z][a-z0-9_]{1,47}$/.test(name) ||
  ['table', 'index', 'action', 'constructor'].includes(name)
)
  throw Error('Usa un nombre en minúsculas, por ejemplo clientes')
const title = name[0].toUpperCase() + name.slice(1)
const files = [
  'src/controllers/items.controller.ts',
  'src/validators/items.ts',
  'src/routes/items.router.ts',
  'sql/items.sql',
]
const registry = 'src/routes/index.ts'
const source = readFileSync(registry, 'utf8')
const marker = 'export const modules = {'
if (!source.includes(marker) || source.includes('import {' + name + 'Router}'))
  throw Error('Revisar registro o módulo duplicado')
const output = files.map((file) => {
  const path = file.replace('items', name)
  if (existsSync(path)) throw Error('Ya existe ' + path)
  let content = readFileSync('scripts/template/' + file, 'utf8').replaceAll(
    'ItemsController',
    title + 'Controller',
  )
  if (file.endsWith('.sql'))
    content = content
      .replaceAll('app.items_', 'app.' + name + '_')
      .replace(/app\.items\b/g, 'app.[' + name + ']')
  else content = content.replaceAll('items', name)
  return [path, content]
})
for (const [file, content] of output)
  writeFileSync(file, content, { flag: 'wx' })
writeFileSync(
  registry,
  'import {' +
    name +
    "Router} from './" +
    name +
    ".router.ts'\n" +
    source.replace(marker, marker + '\n  ' + name + ':' + name + 'Router,'),
)
console.log(
  'Módulo /api/' +
    name +
    ' registrado. Revisa sql/' +
    name +
    '.sql antes de ejecutar npm run db.',
)
