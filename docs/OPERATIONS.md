# Operación, migraciones, pruebas y despliegue

## Configuración

Copie `.env.example` a `.env` (nunca lo versione) y complete:

- `NODE_ENV`, `PORT`.
- SQL Server: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_TRUST_CERT` (`true` solo en desarrollo/pruebas; producción exige certificado válido).
- JWT: `JWT_SECRET` (32+ caracteres), `JWT_ISSUER`, `JWT_AUDIENCE`.
- `CORS_ORIGIN` (origen del frontend) para CORS y validación de origen OIDC.
- `AUTH_MODE`: `local` (por defecto si está ausente) u `oidc`. En modo OIDC: `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` y `OIDC_SCOPE`. Un `AUTH_MODE` inválido o modo OIDC incompleto impide arrancar. Detalles en `docs/AUTH.md`.

`GET /health` responde `200` sin autenticación. La API abre la conexión SQL antes de escuchar. `SIGTERM`/`SIGINT` cierran el servidor HTTP y luego el pool. El middleware de errores responde `500` genérico con referencia de diagnóstico y registra solo método/código/número, nunca cuerpos ni secretos. Si hay proxy inverso, configure `trust proxy` según la topología real antes de confiar en `X-Forwarded-For` (el límite de intentos actual usa la IP de la conexión).

## Instalación y migraciones

```sh
npm ci
npm run build
npm test
npm run db
```

`npm run db` es el ejecutor de migraciones versionadas:

- Descubre `sql/*.sql` con orden lexicográfico estable y registra cada aplicación en `app.migraciones` (`nombre`, `checksum`, `aplicado_en`).
- Calcula SHA-256 normalizando CRLF/LF para que el checksum no cambie entre plataformas.
- Aplica cada archivo en una transacción propia con bloqueo transaccional (`sp_getapplock`): si falla un lote se revierte el archivo completo y no se registra.
- Antes de aplicar la primera migración lee y calcula todos los contenidos, valida el historial completo y detecta cualquier archivo nuevo anterior a uno aplicado que haya cambiado su checksum; si detecta un cambio o una ausencia, aborta con cero aplicaciones (`Migración modificada` / `Migración aplicada ausente`).
- Reejecutar `npm run db` omite lo ya aplicado y es seguro. No ejecuta `DROP TABLE`, `TRUNCATE` ni borra datos existentes.
- Transición desde la base inicial (`000.sql`, `001_log.sql`, `items.sql`): el runner crea `app.migraciones` si no existe y reaplica los scripts idempotentes (`IF OBJECT_ID IS NULL` / `CREATE OR ALTER`) registrando su checksum. Revise respaldos y permisos antes de ejecutar en una base existente.
- Migración limpia: base vacía, ejecute `npm run db` y luego el alta de administrador con `npm run auth-admin -- bootstrap-admin ...` (ver `docs/AUTH.md`).

Instale primero el esquema en una base exclusiva de ensayo. `sql/010_auth.sql`, `sql/020_audit.sql` y `sql/030_admin.sql` contienen tablas, restricciones únicas, claves foráneas y SP parametrizados; `sql/items.sql` y los módulos generados conservan su estructura. El generador documenta los privilegios requeridos en comentarios y no concede permisos automáticamente. Tras generar un módulo, revise el SQL y las rutas antes de aplicarlo.

## Generador de módulos

```sh
npm run module -- clientes
npm run build
npm test
```

Genera controller, validadores, router y SQL en una operación sin sobrescritura parcial. Reserva `auth`, `admin` y los nombres de tablas/objetos de infraestructura (`usuarios`, `roles`, `privilegios`, `rol_privilegios`, `usuario_roles`, `identidades_externas`, `oidc_intentos`, `oidc_intercambios`, `eventos`, `migraciones`, `auditoria`, además de los reservados históricos), rechaza duplicados/colisiones de tabla antes de escribir y mantiene `appFactory` cerrado a módulos `auth`/`admin`. El registro `src/routes/index.ts` se actualiza escribiendo un temporal exclusivo y renombrándolo de forma atómica; si falla la escritura o el reemplazo se eliminan archivos creados y temporales, el registro queda intacto y no quedan residuos. Los archivos generados usan solo SP y el catálogo permanece sin acceso directo; los permisos requeridos se documentan sin `GRANT`. Pruebas en copia aislada: `test/module.test.mjs`, `test/generator.test.mjs`.

## Pruebas

- `npm test`: pruebas unitarias y HTTP con dobles (`node:test`). Incluye contrato de librería SQL, generador, migraciones, validadores, autenticación local, OIDC con emisor de prueba local, administración, auditoría y la regresión estática `test/sql-signatures.test.mjs`, que inspecciona todos los lotes `sql/*.sql` y plantillas para rechazar parámetros repetidos en una firma y verificar aridad de llamadas a funciones. No requiere SQL Server.
- `npm run test:sql`: prueba real opcional; solo se ejecuta con `.env.test` que defina `NODE_ENV=test`, `SQL_TEST=1` y credenciales de una base desechable. Sin ese entorno la prueba se omite y no instala esquemas. Nunca apunte a producción. Incluye pruebas ejecutables de la regla C2 (conjunto completo `ADMIN_PRIVILEGES`, emisor OIDC confiable exacto) y de concurrencia real con dos conexiones y `sp_getapplock`; el test con `FakeDb` no valida el bloqueo real, por lo que esta ejecución se informa como pendiente cuando falta entorno.
- Pasos SQL real: 1) cree una base desechable autorizada; 2) aplique `npm run db` con una cuenta de migración; 3) cree `.env.test` con `NODE_ENV=test`, `SQL_TEST=1` y credenciales de pruebas; 4) ejecute `npm run test:sql`. Si no hay infraestructura autorizada, entregue este procedimiento y marque la integración SQL como pendiente; no reporte SQL real como aprobado.
- Pruebas con dobles y pruebas reales se informan por separado. La cobertura del generador y de OIDC usa dobles/emisor local, no infraestructura comercial.

## Docker y CI

```sh
docker build -t musunet-api .
docker run --rm -p 3000:3000 --env-file .env musunet-api
```

La imagen multi-etapa compila TypeScript con Node 24, poda dependencias de desarrollo, ejecuta como usuario `node` sin root, no copia `.env`, `.atl`, pruebas ni secretos, expone `3000` y declara `HEALTHCHECK` contra `/health`. Las variables se inyectan en tiempo de ejecución; no hay secretos en capas. `npm run db` se ejecuta por separado con permisos de migración.

`.github/workflows/ci.yml` ejecuta en cada push/PR a `main`: `npm ci`, `npm run build`, `npm test`, `npm audit --audit-level=high` y `npm audit --omit=dev --audit-level=high`, con `permissions: contents: read`. No despliega ni usa secretos.

## Limitaciones vigentes

- Integración contra SQL Server real y contenedor SQL Server de pruebas: pendiente de entorno desechable autorizado; los scripts se validan estructuralmente y con dobles.
- OIDC se probó con emisor de prueba local (HTTP permitido solo en entornos no productivos); no se validó contra un proveedor comercial.
- La revocación de JWT existentes no es inmediata: duran hasta 15 minutos. No hay refresh tokens ni cierre de sesión federado.
- El límite de intentos de login es en memoria por proceso; en múltiples instancias use almacén compartido.
- Angular real en copia aislada: ejecutar las pruebas del contrato en el repositorio frontend sin modificarlo; ver estado en el informe de entrega.
