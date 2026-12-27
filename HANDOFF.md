# Relevo · base-backend-musunet

## Dictamen final vigente · código aprobado para GitHub

Codex entrega a OpenCode únicamente la publicación descrita al inicio de odd/tasks/entrega-integral.md. Engram musunet-api-sqlserver #1592. Base a97767f, sin nuevos commits de Codex. Compilación correcta, 66 pruebas aprobadas y 3 SQL omitidas. Producción pendiente de SQL real, Docker e integración Angular. Los registros siguientes son históricos.

## Estado vigente · instalación SQL desbloqueada tras dictamen final

- Fecha 2026-12-27, Santiago de Chile. OpenCode entrega a Codex tras corregir las observaciones del dictamen de instalación SQL. Engram proyecto explícito `musunet-api-sqlserver`, registro #1592, tema `odd/entrega-integral/tasks`; se conservan #1586/#1588 y el trabajo previo de P1/etapa 2.
- Raíz MUSUNET-API-SQLServer, rama `main`, origin `https://github.com/avfortuno/base-backend-musunet.git`. Commit inicial `a97767ff6bf276789f69b0aaa902c2824e915d26`; sin commit ni push nuevos. Sin modificar el repositorio frontend.

## Correcciones del dictamen

- Eliminadas las cuatro declaraciones duplicadas de `@oidc_issuer` en `sql/030_admin.sql`: `app.fn_admin_efectivo`, `app.admin_usuario_eliminar`, `app.admin_rol_eliminar` y `app.admin_identidad_eliminar`. Queda una sola declaración por firma; las llamadas coinciden con la aridad declarada (`fn_admin_efectivo` 4, `fn_admin_efectivo_existe` 2, `fn_admin_recuperacion_completa` 1, helpers 2).
- Nueva regresión sin servidor `test/sql-signatures.test.mjs`: inspecciona todos los lotes SQL de `sql/*.sql` y `scripts/template/sql`, detecta parámetros repetidos dentro de cada firma y verifica aridad de llamadas `app.fn_*`. Prueba sintética con duplicados falla; archivos del proyecto pasan. Demostración fail/pass en copia aislada: reintroducir `@oidc_issuer` duplicado provocó exit 1 con duplicados detectados; restaurado el archivo, exit 0 (3/3).
- `test/sql.test.mjs`: la prueba concurrente C2 cierra `txA` y `txB` con `try/finally` y rollback seguro si falla antes de commit/rollback, además de `catch` noop para la promesa pendiente, evitando bloquear la limpieza.
- Se preservan la paridad `ADMIN_PRIVILEGES` JS/SQL, las pruebas de recuperación, emisor confiable exacto y concurrencia, y las correcciones C1/C3/C4/C5/C6 aprobadas.

## Evidencia ejecutada

- Copia limpia `musunet-final4` sin `.env`, `node_modules`, `dist`, `.atl`, `tmp`: Node v24.16.0, npm 11.13.0. `npm ci` exit 0 (154 paquetes, 0 vulnerabilidades); `npm run build` exit 0; `npm test` exit 0 (**69 pruebas: 66 aprobadas, 0 fallos, 3 omitidas SQL real**); `npm audit` exit 0; `npm audit --omit=dev` exit 0.
- En la misma copia: `npm run module -- clientes` exit 0; build exit 0; `npm test` exit 0 (**70 pruebas: 67 aprobadas, 3 omitidas**).
- `node --check` de scripts y librerías (`module.mjs`, `db.mjs`, `auth-admin.mjs`, `migrator.mjs`, `admin-privileges.mjs`, `generator.mjs`, `oidc-cli.mjs`): exit 0. `git diff --check` exit 0; sin secretos reales detectados; `dist`, `.env`, `node_modules`, `.atl` y temporales fuera de la entrega.
- Angular real en copia aislada de `82f1759` (revalidación previa preservada): `npm test` 113/113, `npm run build` exit 0; frontend sin modificar.

## Pendientes y riesgos

- **SQL Server real (omisión declarada):** sin entorno desechable autorizado con `.env.test`, `NODE_ENV=test` y `SQL_TEST=1`; no se instaló desde cero, no se verificó reejecución y las tres pruebas SQL de `test/sql.test.mjs` (incluida C2 recuperación/emisor/concurrencia real) quedan omitidas. Pasos en `docs/OPERATIONS.md`; no tocar bases existentes sin autorización.
- **Docker:** CLI presente, daemon no disponible (`dockerDesktopLinuxEngine` no conecta); `docker build`/`docker run` no ejecutados. Dockerfile validado estáticamente.
- **Flujo Angular contra API real:** no ejecutado (requiere API + SQL desechable); contrato Angular en copia aislada y flujos HTTP de API con dobles ejecutados.
- Vigencia residual JWT 15 minutos, sin refresh/revocación inmediata/cierre federado; límite de intentos en memoria por proceso.
- Sin commit ni push; control devuelto a Codex para aprobación.
