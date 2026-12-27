import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (file) => readFileSync(join(root, file), 'utf8')
test('plantilla de entorno sin secretos y con variables de acceso', () => {
  const env = read('.env.example')
  assert.match(env, /^AUTH_MODE=local$/m)
  assert.match(env, /^OIDC_ISSUER=$/m)
  assert.match(env, /^OIDC_CLIENT_SECRET=$/m)
  assert.match(env, /^JWT_SECRET=$/m)
  assert.match(env, /^DB_PASSWORD=$/m)
  assert.doesNotMatch(env, /(JWT_SECRET|DB_PASSWORD|OIDC_CLIENT_SECRET)=\S+/)
})
test('Dockerfile endurecido con healthcheck y sin secretos', () => {
  const dockerfile = read('Dockerfile')
  assert.match(dockerfile, /RUN npm ci/)
  assert.match(dockerfile, /npm prune --omit=dev/)
  assert.match(dockerfile, /USER node/)
  assert.match(dockerfile, /HEALTHCHECK/)
  assert.match(dockerfile, /CMD \["node", "dist\/index\.js"\]/)
  assert.doesNotMatch(dockerfile, /ENV\s+(JWT_SECRET|DB_PASSWORD|OIDC_CLIENT_SECRET)=/)
  assert.doesNotMatch(dockerfile, /COPY \. /)
  const ignore = read('.dockerignore')
  assert.match(ignore, /^\*$/m)
  assert.doesNotMatch(ignore, /!\.env/)
})
test('CI de solo verificación con privilegios mínimos', () => {
  const ci = read('.github/workflows/ci.yml')
  assert.match(ci, /permissions:\n\s+contents: read/)
  for (const expected of [
    'npm ci',
    'npm run build',
    'npm test',
    'npm audit --audit-level=high',
    'npm audit --omit=dev --audit-level=high',
  ])
    assert.ok(ci.includes(expected), expected)
  assert.doesNotMatch(ci, /secrets\.|deploy|publish|push\s+origin/i)
})
test('script de operador no acepta contraseña por argumento', () => {
  const script = read('scripts/auth-admin.mjs')
  assert.match(script, /readSecret/)
  assert.match(script, /hashPassword/)
  assert.doesNotMatch(script, /options\.password/)
  assert.doesNotMatch(script, /console\.log\([^\n]*password/)
  assert.match(script, /assign-identity/)
  const docs = read('docs/AUTH.md')
  assert.match(docs, /bootstrap-admin/)
  assert.match(docs, /reset-password/)
  assert.match(docs, /assign-identity/)
  assert.match(docs, /GRANT EXECUTE ON SCHEMA::app/)
  assert.match(docs, /administrador efectivo|administrador recuperable/i)
  assert.match(docs, /ADMIN_PRIVILEGES/)
  assert.match(docs, /OIDC_ISSUER/)
  assert.match(docs, /enableNonRepudiationChecks/)
  assert.match(docs, /musunet_oidc_browser/)
  assert.match(docs, /Latin1_General_100_BIN2/)
  const operations = read('docs/OPERATIONS.md')
  assert.match(operations, /Migración modificada/)
  assert.match(operations, /test:sql/)
  assert.match(operations, /HEALTHCHECK/)
  assert.match(operations, /renombrándolo de forma atómica|atómica/)
  assert.match(operations, /cero aplicaciones/)
})
