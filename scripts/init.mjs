import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
const env = readFileSync('.env.example', 'utf8').replace(
  'JWT_SECRET=',
  'JWT_SECRET=' + randomBytes(48).toString('hex'),
)
writeFileSync('.env', env, { flag: 'wx', mode: 0o600 })
console.log('Completa las variables DB_ en .env')
