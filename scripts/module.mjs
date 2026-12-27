import { generateModule } from './lib/generator.mjs'
const name = process.argv[2]
const result = generateModule(name)
console.log(
  'Módulo /api/' +
    name +
    ' registrado. Revisa sql/' +
    name +
    '.sql antes de ejecutar npm run db.',
)
console.log(
  'Privilegios requeridos (no concedidos automáticamente): ' +
    result.privileges.join(', '),
)
