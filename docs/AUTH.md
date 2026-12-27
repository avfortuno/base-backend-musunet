# Autenticación, administración y auditoría

La API decide un modo de acceso por despliegue con `AUTH_MODE`. Ausente equivale a `local`. Un valor inválido o un modo `oidc` con variables incompletas impide iniciar el proceso. Nunca se habilita el modo local por un fallo del proveedor externo. Angular no ofrece selector de política.

## Modelo de datos

Los scripts versionados se aplican en orden con `npm run db` (ver `docs/OPERATIONS.md`). Todos los accesos usan procedimientos almacenados con parámetros tipados y transacciones cuando escriben datos.

- `app.usuarios`: `id`, `email` único, `nombre`, `password_hash`, `activo`, marcas de fecha. Sin cuentas ni contraseñas precargadas.
- `app.roles`: `id`, `nombre` único, `activo`, `es_admin`, marcas de fecha. Un administrador activo es un usuario activo con un rol activo `es_admin=1`.
- `app.privilegios`: catálogo único de claves `MÉTODO /api/...`.
- `app.rol_privilegios`: relación N:M rol-privilegio con borrado en cascada.
- `app.usuario_roles`: asignaciones N:M usuario-rol con borrado en cascada desde usuario.
- `app.identidades_externas`: `usuario_id`, `emisor`, `sujeto`, `activo`, unicidad por `(emisor, sujeto)` con intercalación binaria `Latin1_General_100_BIN2` en ambas columnas y comparaciones binarias explícitas: los valores de OIDC son opacos y distinguen mayúsculas/minúsculas; no se normalizan ni truncan. La asociación OIDC es explícita, nunca por correo.
- `app.oidc_intentos`: hash de `state`, hash del secreto efímero del navegador, `nonce`, `code_verifier`, expiración y uso único del intento de autorización.
- `app.oidc_intercambios`: hash de token de intercambio, usuario, expiración y uso único. El token crudo solo viaja en la cookie breve.
- `app.auditoria`: `fecha`, `actor_id`, `rol_id`, `accion`, `resultado`, `referencia`. Sin contraseñas, hashes, tokens ni payloads sensibles.

Los SP de escritura administrativa requieren transacción activa y toman `sp_getapplock` transaccional (`musunet.admin`) para serializar cambios concurrentes, incluida la comprobación del último administrador activo. `ops_bootstrap_admin` y `ops_restablecer_password` también exigen transacción.

## Alta inicial y recuperación administrativa

El operador debe usar una cuenta SQL con permiso de ejecución sobre los SP de operador y de auditoría. No se almacenan secretos en argumentos, logs ni repositorio: la contraseña se lee por entrada estándar o prompt oculto y se guarda solo como hash scrypt con sal individual.

```sh
npm run auth-admin -- bootstrap-admin --email admin@ejemplo.cl --nombre "Administrador"
npm run auth-admin -- bootstrap-admin --email admin@ejemplo.cl --nombre "Administrador" --issuer https://id.example.cl --subject sub-inicial
npm run auth-admin -- reset-password --email admin@ejemplo.cl
npm run auth-admin -- assign-identity --email admin@ejemplo.cl --issuer https://id.example.cl --subject sub-recuperacion
```

`bootstrap-admin` crea el rol administrador indicado con el catálogo completo de privilegios administrativos (`scripts/lib/admin-privileges.mjs`) si no existe, o exige que el rol existente sea administrador activo con permisos administrativos efectivos, crea el usuario activo y lo asigna. Con `--issuer` y `--subject` crea además una identidad OIDC activa de forma transaccional; ambos son obligatorios cuando `AUTH_MODE=oidc`, porque sin identidad activa del emisor confiable no hay administrador recuperable en ese modo. El CLI valida que `--issuer` coincida exactamente con `OIDC_ISSUER` configurado en el servidor; el emisor de confianza nunca se toma del cuerpo HTTP. Rechaza un correo existente: la recuperación usa `reset-password` (local) o `assign-identity` (OIDC: solo acepta el emisor `OIDC_ISSUER`, reactiva una identidad del mismo usuario o asigna un sujeto nuevo; rechaza una identidad de otro usuario o de otro emisor). `reset-password` actualiza el hash del usuario existente y no reactiva cuentas inactivas. Si la contraseña se canaliza por tubería, use un gestor de secretos; no la escriba en el historial ni en archivos del proyecto. `--issuer` y `--subject` son datos opacos sensibles a mayúsculas y no se registran en logs de salida.

Roles y privilegios adicionales se gestionan desde `/api/admin` con un JWT que contenga los privilegios administrativos correspondientes. No hay usuarios, contraseñas, privilegios ni concesiones SQL automáticas en `sql/` ni en el generador.

### Permisos SQL mínimos

- Migraciones/instalación: cuenta separada con DDL sobre el esquema `app` y `app.migraciones` (propietario o `db_ddladmin` acotado).
- Ejecución de la API: usuario sin permisos de tabla; `GRANT EXECUTE ON SCHEMA::app TO [musunet_api];`. Los SP acceden a las tablas por encadenamiento de propiedad. Conceda solo los SP que la aplicación invoque.
- Operador: usuario separado con `EXECUTE` solo sobre `app.ops_bootstrap_admin`, `app.ops_restablecer_password` y `app.auditoria_registrar`.
- Datos de prueba: use cuentas, correos y sujetos sintéticos en una base desechable. No copie datos productivos.

## Acceso local (predeterminado)

- `GET /api/auth/config` → `200 {"mode":"local"}` sin secretos ni caché.
- `POST /api/auth/login` con `{"email","password"}` → `200 {"accessToken"}`. Formato validado con Zod estricto; el correo se normaliza a minúsculas.
- Hash adaptativo scrypt (`N=32768`, `r=8`, `p=1`, 64 bytes) con sal aleatoria de 16 bytes y comparación en tiempo constante.
- Solo cuentas activas con al menos un rol activo. Cuenta inexistente, inactiva, contraseña incorrecta o sin roles responden el mismo `401 {"msg":"Credenciales inválidas"}`. El límite de intentos fallidos es por IP (por defecto 10 cada 15 minutos; configurable en pruebas con `loginLimit`).
- El JWT interno incluye `sub` (id interno), `iss`, `aud`, `iat`, `exp` de 900 segundos y `roles` con `id` string y `privilegios`. Se mantienen `Authorization: Bearer`, cabecera `rol` y autorización exacta por método y ruta.
- Todas las respuestas de `/api/auth` llevan `Cache-Control: no-store` y `Pragma: no-cache`.
- Cierre local de Angular: descarta el token en memoria. La API no implementa refresh, revocación inmediata ni cierre federado. Un JWT ya emitido sigue vigente hasta su `exp` (máximo 15 minutos); bajas y cambios de permisos surten efecto desde el siguiente login/emisión de JWT. Documente esta vigencia residual.

## OIDC opcional por despliegue

Variables requeridas con `AUTH_MODE=oidc`: `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`; opcional `OIDC_SCOPE` (por defecto `openid email profile`). En producción el emisor y el retorno deben ser HTTPS. El arranque descubre el emisor con `openid-client`; un proveedor incompleto o inaccesible impide iniciar.

- `GET /api/auth/oidc/start`: exclusivo de modo OIDC. Genera `state`, `nonce`, PKCE `S256` y un secreto efímero de navegador; persiste hash de estado, hash del secreto de navegador, nonce y verifier con expiración de 10 minutos; responde `302` a la autorización y fija la cookie `musunet_oidc_browser` `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api/auth/oidc/callback`, `Max-Age=600`. No expone secretos de cliente.
- `GET /api/auth/oidc/callback`: exclusivo de modo OIDC. Exige la cookie `musunet_oidc_browser` del navegador iniciador y consume atómicamente el intento por la pareja hash de estado + hash del secreto de navegador (un solo uso; una cookie ausente o distinta no consume el intento ni emite sesión). Intercambia el código con `openid-client` configurado con `enableNonRepudiationChecks`, de modo que valida firma del ID token contra JWKS, emisor, audiencia, vigencia, `state` y `nonce`. Asocia por `iss` y `sub` exactos con una identidad activa de un usuario activo con rol activo. Si todo es válido, crea un intercambio de un solo uso (120 segundos) y responde `302` a `/acceso/retorno` con cookie `musunet_oidc` `HttpOnly`, `Secure`, `SameSite=Lax` y `Path=/api/auth/oidc/exchange`; siempre limpia `musunet_oidc_browser`. Errores, reintentos, replay o identidades sin asignación redirigen a `/acceso/retorno` sin cookie de sesión y auditan el rechazo.
- `POST /api/auth/oidc/exchange`: exclusivo de modo OIDC. El intercambio es un paso separado de la cookie de navegador. Exige `Content-Type: application/json` y `Origin` igual a `CORS_ORIGIN` configurado (o al origen de la solicitud si no hay `CORS_ORIGIN`), consume atómicamente la cookie (un solo uso, invalida al responder) y devuelve `200 {"accessToken"}` con el JWT interno. Replay, cookie ausente o expirada responden `401` genérico. Un error de origen/contenido responde `403` sin consumir el intercambio.
- Sin fallback a local: en modo OIDC `POST /api/auth/login` responde `404`; en modo local los endpoints OIDC responden `404`.
- Los tokens del proveedor y los secretos de cliente nunca llegan a Angular ni se registran. El emisor de prueba de `test/oidc.test.mjs` es local, sintético y solo para pruebas.

## Administración

Todo `/api/admin` exige Bearer y privilegio exacto por método y ruta; sin credenciales `401`, sin privilegio `403`. Los cuerpos son objetos Zod estrictos (campos desconocidos se rechazan con `400`), evitando asignaciones masivas como `esAdmin` o hashes.

Recursos y rutas relativas a `/api/admin`:

- Usuarios: `POST /usuarios/table`, `POST /usuarios/crear`, `POST /usuarios/obtener`, `PUT /usuarios/actualizar`, `DELETE /usuarios/eliminar`, `POST /usuarios/asignar-roles`.
- Roles: `POST /roles/table`, `POST /roles/crear`, `POST /roles/obtener`, `PUT /roles/actualizar`, `DELETE /roles/eliminar`. Las actualizaciones reemplazan privilegios de forma transaccional.
- Identidades externas: `POST /identidades/table`, `POST /identidades/crear`, `POST /identidades/obtener`, `PUT /identidades/actualizar`, `DELETE /identidades/eliminar`.

Los listados usan el contrato paginado (`filter`, `sortColumn`, `sortDirection`, `pageIndex`, `pageSize`) con `data` y `totalRows`; las respuestas usan `{status, ok, err, msg, data, totalRows}`. Crear responde `201`; conflictos y reglas de negocio (duplicados, rol inválido, último administrador) responden `422` con mensaje sin detalles internos.

### Política de delegación y administrador efectivo

El permiso de ruta del JWT no basta por sí solo para delegar. Cada escritura administrativa exige, dentro de la misma transacción y con bloqueo `sp_getapplock`, un **administrador efectivo** según el estado vigente en base de datos:

- **Autorización ordinaria del actor:** usuario activo, asignado al rol indicado en la cabecera `rol`, rol activo con `es_admin=1` y al menos un privilegio de `/api/admin/...`. En modo OIDC exige además una identidad externa activa del emisor confiable `OIDC_ISSUER` (comparación binaria exacta). Un operador delegado con un subconjunto de privilegios administrativos puede ejecutar operaciones dentro de su autoridad; no se le exige el conjunto completo.
- **Criterio de supervivencia / recuperación:** el administrador que sobrevive debe tener en un mismo rol activo `es_admin=1` el conjunto completo de `ADMIN_PRIVILEGES` de `scripts/lib/admin-privileges.mjs` (paridad verificada por prueba contra la lista SQL de `fn_admin_recuperacion_completa`). Tener solo permisos de lectura o un subconjunto no cuenta como recuperación efectiva. En modo OIDC debe contar además con una identidad externa activa del emisor confiable `OIDC_ISSUER`, con comparación exacta; una identidad de otro emisor no cuenta. En modo local no se exige identidad.
- Un actor desactivado, sin rol vigente, sin identidad del emisor confiable en OIDC o con JWT desactualizado es rechazado aunque su token aún tenga privilegios de ruta. El emisor confiable proviene de la configuración del servidor (`OIDC_ISSUER`), nunca del cuerpo HTTP, y se propaga a las comprobaciones SQL dentro de la transacción.

Reglas de autoridad sobre lo que se modifica:

- Los privilegios concedidos al crear/actualizar roles deben ser subconjunto de los privilegios vigentes del rol actor; no se puede crear ni actualizar un rol más privilegiado que el propio.
- Solo se pueden actualizar o eliminar roles cuyos privilegios actuales estén contenidos en los del rol actor (gestión de roles superiores denegada).
- Los usuarios objetivo y los roles que se asignan deben estar dentro de la autoridad del actor; no se puede asignar ni gestionar un usuario o rol con privilegios superiores. No se pueden modificar los propios roles (`/usuarios/asignar-roles` sobre el actor queda denegado).
- Las identidades externas protegidas (de usuarios con privilegios superiores) no pueden reasignarse ni modificarse desde un rol de menor autoridad; se exige que el actor cubra los privilegios del propietario anterior y del nuevo. Emisor y sujeto se conservan exactos, sensibles a mayúsculas, con intercalación binaria.
- Las operaciones de concesión sensibles (roles, privilegios, asignaciones e identidades) solo las ejecuta un administrador efectivo; un rol con permiso de ruta administrativo pero sin `es_admin=1` recibe `422 Autoridad insuficiente`.

Debe sobrevivir **al menos un administrador recuperable activo** tras cada mutación que pueda eliminarlo: desactivar/eliminar usuarios, cambiar sus roles, reemplazar privilegios de un rol, desactivar/eliminar el rol administrador o desactivar/eliminar/reasignar identidades externas. La comprobación exige el conjunto completo `ADMIN_PRIVILEGES` en un mismo rol activo `es_admin=1`; dejar solo lectura, un subconjunto de permisos o una identidad de otro emisor como única recuperación se rechaza con rollback íntegro. En modo OIDC la comprobación incluye una identidad activa del emisor `OIDC_ISSUER` exacto. Las operaciones se serializan con bloqueo transaccional (`sp_getapplock`) para evitar carreras; si dos solicitudes concurrentes intentan degradar administradores distintos, solo una puede dejar el sistema sin otro administrador recuperable. Un fallo técnico o de auditoría revierte la escritura. `test/sql.test.mjs` incluye pruebas SQL ejecutables de esta regla y de concurrencia con dos conexiones para entorno desechable autorizado (`SQL_TEST=1`); si no existe ese entorno se informan omitidas y el test con dobles no sustituye la validación real de `sp_getapplock`.

## Auditoría y consistencia

Cada login local, evento OIDC y cambio administrativo registra actor, rol, acción, resultado, fecha y referencia. Los cambios administrativos ejecutan el SP de escritura y `app.auditoria_registrar` dentro de la misma transacción: si la auditoría falla se revierte el cambio y la respuesta es `500` genérica con referencia. Los rechazos funcionales revierten y auditan `rejected` fuera de la transacción. No se guardan contraseñas, hashes, tokens, correos ni payloads en auditoría. Los eventos de autenticación denegados usan actor nulo o id interno y referencia nula sin exponer datos sensibles.
