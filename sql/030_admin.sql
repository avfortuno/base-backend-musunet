CREATE OR ALTER FUNCTION app.fn_admin_recuperacion_completa (@rol_id int)
RETURNS bit
AS
BEGIN
 IF @rol_id IS NULL RETURN 0;
 -- ADMIN_PRIVILEGES_REQUIRED_BEGIN
 IF (
  SELECT COUNT(DISTINCT p.clave)
  FROM app.rol_privilegios rp
  JOIN app.privilegios p ON p.id=rp.privilegio_id
  WHERE rp.rol_id=@rol_id
   AND p.clave IN (
    N'POST /api/admin/usuarios/table',
    N'POST /api/admin/usuarios/crear',
    N'POST /api/admin/usuarios/obtener',
    N'PUT /api/admin/usuarios/actualizar',
    N'DELETE /api/admin/usuarios/eliminar',
    N'POST /api/admin/usuarios/asignar-roles',
    N'POST /api/admin/roles/table',
    N'POST /api/admin/roles/crear',
    N'POST /api/admin/roles/obtener',
    N'PUT /api/admin/roles/actualizar',
    N'DELETE /api/admin/roles/eliminar',
    N'POST /api/admin/identidades/table',
    N'POST /api/admin/identidades/crear',
    N'POST /api/admin/identidades/obtener',
    N'PUT /api/admin/identidades/actualizar',
    N'DELETE /api/admin/identidades/eliminar'
   )
 ) < 16 RETURN 0;
 -- ADMIN_PRIVILEGES_REQUIRED_END
 RETURN 1;
END;
GO
CREATE OR ALTER FUNCTION app.fn_admin_efectivo
 (@actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500))
RETURNS bit
AS
BEGIN
 IF EXISTS (
  SELECT 1 FROM app.usuarios u
  JOIN app.usuario_roles ur ON ur.usuario_id=u.id AND ur.rol_id=@rol_id
  JOIN app.roles r ON r.id=ur.rol_id AND r.activo=1 AND r.es_admin=1
  WHERE u.id=@actor_id AND u.activo=1
   AND EXISTS (
    SELECT 1 FROM app.rol_privilegios rp
    JOIN app.privilegios p ON p.id=rp.privilegio_id
    WHERE rp.rol_id=r.id AND p.clave LIKE N'%/api/admin/%'
   )
   AND (@auth_mode=N'local' OR (
    @oidc_issuer IS NOT NULL AND EXISTS (
     SELECT 1 FROM app.identidades_externas i
     WHERE i.usuario_id=u.id AND i.activo=1
      AND i.emisor=@oidc_issuer COLLATE Latin1_General_100_BIN2
    )
   ))
 ) RETURN 1;
 RETURN 0;
END;
GO
CREATE OR ALTER FUNCTION app.fn_admin_efectivo_existe
 (@auth_mode nvarchar(10), @oidc_issuer nvarchar(500))
RETURNS bit
AS
BEGIN
 IF EXISTS (
  SELECT 1 FROM app.usuarios u
  JOIN app.usuario_roles ur ON ur.usuario_id=u.id
  JOIN app.roles r ON r.id=ur.rol_id AND r.activo=1 AND r.es_admin=1
  WHERE u.activo=1
   AND app.fn_admin_recuperacion_completa(r.id)=1
   AND (@auth_mode=N'local' OR (
    @oidc_issuer IS NOT NULL AND EXISTS (
     SELECT 1 FROM app.identidades_externas i
     WHERE i.usuario_id=u.id AND i.activo=1
      AND i.emisor=@oidc_issuer COLLATE Latin1_General_100_BIN2
    )
   ))
 ) RETURN 1;
 RETURN 0;
END;
GO
CREATE OR ALTER FUNCTION app.fn_rol_subconjunto (@rol_id int, @actor_rol_id int)
RETURNS bit
AS
BEGIN
 IF EXISTS (
  SELECT 1 FROM app.rol_privilegios rp
  JOIN app.privilegios p ON p.id=rp.privilegio_id
  WHERE rp.rol_id=@rol_id
   AND NOT EXISTS (
    SELECT 1 FROM app.rol_privilegios arp
    JOIN app.privilegios ap ON ap.id=arp.privilegio_id
    WHERE arp.rol_id=@actor_rol_id AND ap.clave=p.clave
   )
 ) RETURN 0;
 RETURN 1;
END;
GO
CREATE OR ALTER FUNCTION app.fn_privilegios_subconjunto
 (@privilegios_json nvarchar(max), @actor_rol_id int)
RETURNS bit
AS
BEGIN
 IF EXISTS (
  SELECT 1 FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
  WHERE LEN(TRIM(j.clave))>0
   AND NOT EXISTS (
    SELECT 1 FROM app.rol_privilegios arp
    JOIN app.privilegios ap ON ap.id=arp.privilegio_id
    WHERE arp.rol_id=@actor_rol_id AND ap.clave=j.clave
   )
 ) RETURN 0;
 RETURN 1;
END;
GO
CREATE OR ALTER FUNCTION app.fn_usuario_subconjunto (@usuario_id int, @actor_rol_id int)
RETURNS bit
AS
BEGIN
 IF EXISTS (
  SELECT 1 FROM app.usuario_roles ur
  JOIN app.rol_privilegios rp ON rp.rol_id=ur.rol_id
  JOIN app.privilegios p ON p.id=rp.privilegio_id
  WHERE ur.usuario_id=@usuario_id
   AND NOT EXISTS (
    SELECT 1 FROM app.rol_privilegios arp
    JOIN app.privilegios ap ON ap.id=arp.privilegio_id
    WHERE arp.rol_id=@actor_rol_id AND ap.clave=p.clave
   )
 ) RETURN 0;
 RETURN 1;
END;
GO
CREATE OR ALTER FUNCTION app.fn_roles_json_subconjunto
 (@roles_json nvarchar(max), @actor_rol_id int)
RETURNS bit
AS
BEGIN
 IF EXISTS (
  SELECT 1 FROM OPENJSON(ISNULL(@roles_json,N'[]')) WITH (id int '$') j
  LEFT JOIN app.roles r ON r.id=j.id AND r.activo=1
  WHERE r.id IS NULL
 ) RETURN 0;
 IF EXISTS (
  SELECT 1 FROM OPENJSON(ISNULL(@roles_json,N'[]')) WITH (id int '$') j
  JOIN app.rol_privilegios rp ON rp.rol_id=j.id
  JOIN app.privilegios p ON p.id=rp.privilegio_id
  WHERE NOT EXISTS (
   SELECT 1 FROM app.rol_privilegios arp
   JOIN app.privilegios ap ON ap.id=arp.privilegio_id
   WHERE arp.rol_id=@actor_rol_id AND ap.clave=p.clave
  )
 ) RETURN 0;
 RETURN 1;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_usuarios_listar
 @filter nvarchar(120)=N'', @sortColumn nvarchar(32)=N'id',
 @sortDirection varchar(4)='asc', @pageIndex int=0, @pageSize int=10
AS
BEGIN
 SET NOCOUNT ON;
 IF @pageIndex NOT BETWEEN 0 AND 20000000 OR @pageSize NOT BETWEEN 1 AND 100
    OR @sortColumn NOT IN ('id','email','nombre','activo')
    OR @sortDirection NOT IN ('asc','desc')
  THROW 50002, 'Paginación inválida', 1;
 SELECT id,email,nombre,activo INTO #admin_usuarios
 FROM app.usuarios
 WHERE @filter=N'' OR CHARINDEX(@filter,CONCAT(id,N' ',email,N' ',nombre) COLLATE Latin1_General_100_CI_AI)>0;
 SELECT id,email,nombre,activo FROM #admin_usuarios
 ORDER BY
  CASE WHEN @sortColumn='id' AND @sortDirection='asc' THEN id END ASC,
  CASE WHEN @sortColumn='id' AND @sortDirection='desc' THEN id END DESC,
  CASE WHEN @sortColumn='email' AND @sortDirection='asc' THEN email END ASC,
  CASE WHEN @sortColumn='email' AND @sortDirection='desc' THEN email END DESC,
  CASE WHEN @sortColumn='nombre' AND @sortDirection='asc' THEN nombre END ASC,
  CASE WHEN @sortColumn='nombre' AND @sortDirection='desc' THEN nombre END DESC,
  CASE WHEN @sortColumn='activo' AND @sortDirection='asc' THEN CONVERT(int,activo) END ASC,
  CASE WHEN @sortColumn='activo' AND @sortDirection='desc' THEN CONVERT(int,activo) END DESC,
  id ASC
 OFFSET (@pageIndex*@pageSize) ROWS FETCH NEXT @pageSize ROWS ONLY;
 SELECT COUNT(*) AS totalRows FROM #admin_usuarios;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_usuarios_obtener @id int
AS
BEGIN
 SET NOCOUNT ON;
 SELECT id,email,nombre,activo FROM app.usuarios WHERE id=@id;
 SELECT r.id,r.nombre,r.activo FROM app.usuario_roles ur
 JOIN app.roles r ON r.id=ur.rol_id WHERE ur.usuario_id=@id ORDER BY r.id;
 SELECT id,emisor,sujeto,activo FROM app.identidades_externas
 WHERE usuario_id=@id ORDER BY id;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_usuario_crear
 @email nvarchar(254), @nombre nvarchar(120), @password_hash nvarchar(255),
 @activo bit, @roles_json nvarchar(max),
 @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT, @id int OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo crear usuario',@id=NULL;
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF EXISTS(SELECT 1 FROM app.usuarios WHERE email=@email)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Correo duplicado';
   RETURN;
  END;
  IF app.fn_roles_json_subconjunto(@roles_json,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol inválido o fuera de tu autoridad';
   RETURN;
  END;
  INSERT INTO app.usuarios(email,nombre,password_hash,activo)
  VALUES (@email,@nombre,@password_hash,@activo);
  SET @id=SCOPE_IDENTITY();
  INSERT INTO app.usuario_roles(usuario_id,rol_id)
  SELECT DISTINCT @id,j.id FROM OPENJSON(ISNULL(@roles_json,N'[]')) WITH (id int '$') j;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo crear usuario',@id=NULL;
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_usuario_actualizar
 @id int, @email nvarchar(254), @nombre nvarchar(120), @activo bit,
 @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo actualizar usuario';
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF NOT EXISTS(SELECT 1 FROM app.usuarios WHERE id=@id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario inexistente';
   RETURN;
  END;
  IF app.fn_usuario_subconjunto(@id,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario con privilegios superiores';
   RETURN;
  END;
  IF EXISTS(SELECT 1 FROM app.usuarios WHERE email=@email AND id<>@id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Correo duplicado';
   RETURN;
  END;
  UPDATE app.usuarios
  SET email=@email,nombre=@nombre,activo=@activo,actualizado_en=SYSUTCDATETIME()
  WHERE id=@id;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo actualizar usuario';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_usuario_eliminar
 @id int, @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo eliminar usuario';
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF NOT EXISTS(SELECT 1 FROM app.usuarios WHERE id=@id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario inexistente';
   RETURN;
  END;
  IF app.fn_usuario_subconjunto(@id,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario con privilegios superiores';
   RETURN;
  END;
  DELETE FROM app.usuarios WHERE id=@id;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo eliminar usuario';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_usuario_asignar_roles
 @id int, @roles_json nvarchar(max),
 @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudieron asignar roles';
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF @id=@actor_id
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'No puedes modificar tus propios roles';
   RETURN;
  END;
  IF NOT EXISTS(SELECT 1 FROM app.usuarios WHERE id=@id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario inexistente';
   RETURN;
  END;
  IF app.fn_usuario_subconjunto(@id,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario con privilegios superiores';
   RETURN;
  END;
  IF app.fn_roles_json_subconjunto(@roles_json,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol inválido o fuera de tu autoridad';
   RETURN;
  END;
  DELETE FROM app.usuario_roles WHERE usuario_id=@id;
  INSERT INTO app.usuario_roles(usuario_id,rol_id)
  SELECT DISTINCT @id,j.id FROM OPENJSON(ISNULL(@roles_json,N'[]')) WITH (id int '$') j;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudieron asignar roles';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_roles_listar
 @filter nvarchar(120)=N'', @sortColumn nvarchar(32)=N'id',
 @sortDirection varchar(4)='asc', @pageIndex int=0, @pageSize int=10
AS
BEGIN
 SET NOCOUNT ON;
 IF @pageIndex NOT BETWEEN 0 AND 20000000 OR @pageSize NOT BETWEEN 1 AND 100
    OR @sortColumn NOT IN ('id','nombre','activo','esAdmin')
    OR @sortDirection NOT IN ('asc','desc')
  THROW 50002, 'Paginación inválida', 1;
 SELECT id,nombre,activo,es_admin AS esAdmin INTO #admin_roles
 FROM app.roles
 WHERE @filter=N'' OR CHARINDEX(@filter,CONCAT(id,N' ',nombre) COLLATE Latin1_General_100_CI_AI)>0;
 SELECT id,nombre,activo,esAdmin FROM #admin_roles
 ORDER BY
  CASE WHEN @sortColumn='id' AND @sortDirection='asc' THEN id END ASC,
  CASE WHEN @sortColumn='id' AND @sortDirection='desc' THEN id END DESC,
  CASE WHEN @sortColumn='nombre' AND @sortDirection='asc' THEN nombre END ASC,
  CASE WHEN @sortColumn='nombre' AND @sortDirection='desc' THEN nombre END DESC,
  CASE WHEN @sortColumn='activo' AND @sortDirection='asc' THEN CONVERT(int,activo) END ASC,
  CASE WHEN @sortColumn='activo' AND @sortDirection='desc' THEN CONVERT(int,activo) END DESC,
  CASE WHEN @sortColumn='esAdmin' AND @sortDirection='asc' THEN CONVERT(int,esAdmin) END ASC,
  CASE WHEN @sortColumn='esAdmin' AND @sortDirection='desc' THEN CONVERT(int,esAdmin) END DESC,
  id ASC
 OFFSET (@pageIndex*@pageSize) ROWS FETCH NEXT @pageSize ROWS ONLY;
 SELECT COUNT(*) AS totalRows FROM #admin_roles;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_roles_obtener @id int
AS
BEGIN
 SET NOCOUNT ON;
 SELECT id,nombre,activo,es_admin AS esAdmin FROM app.roles WHERE id=@id;
 SELECT p.clave FROM app.rol_privilegios rp
 JOIN app.privilegios p ON p.id=rp.privilegio_id
 WHERE rp.rol_id=@id ORDER BY p.clave;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_rol_crear
 @nombre nvarchar(80), @activo bit, @es_admin bit, @privilegios_json nvarchar(max),
 @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT, @id int OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo crear rol',@id=NULL;
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF app.fn_privilegios_subconjunto(@privilegios_json,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Privilegio fuera de tu autoridad';
   RETURN;
  END;
  IF EXISTS(SELECT 1 FROM app.roles WHERE nombre=@nombre)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol duplicado';
   RETURN;
  END;
  INSERT INTO app.roles(nombre,activo,es_admin) VALUES (@nombre,@activo,@es_admin);
  SET @id=SCOPE_IDENTITY();
  INSERT INTO app.privilegios(clave)
  SELECT DISTINCT j.clave
  FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
  WHERE LEN(TRIM(j.clave))>0
   AND NOT EXISTS(SELECT 1 FROM app.privilegios p WHERE p.clave=j.clave);
  INSERT INTO app.rol_privilegios(rol_id,privilegio_id)
  SELECT DISTINCT @id,p.id
  FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
  JOIN app.privilegios p ON p.clave=j.clave
  WHERE LEN(TRIM(j.clave))>0;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo crear rol',@id=NULL;
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_rol_actualizar
 @id int, @nombre nvarchar(80), @activo bit, @es_admin bit, @privilegios_json nvarchar(max),
 @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo actualizar rol';
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF NOT EXISTS(SELECT 1 FROM app.roles WHERE id=@id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol inexistente';
   RETURN;
  END;
  IF app.fn_rol_subconjunto(@id,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol superior fuera de tu autoridad';
   RETURN;
  END;
  IF app.fn_privilegios_subconjunto(@privilegios_json,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Privilegio fuera de tu autoridad';
   RETURN;
  END;
  IF EXISTS(SELECT 1 FROM app.roles WHERE nombre=@nombre AND id<>@id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol duplicado';
   RETURN;
  END;
  UPDATE app.roles
  SET nombre=@nombre,activo=@activo,es_admin=@es_admin,actualizado_en=SYSUTCDATETIME()
  WHERE id=@id;
  DELETE FROM app.rol_privilegios WHERE rol_id=@id;
  INSERT INTO app.privilegios(clave)
  SELECT DISTINCT j.clave
  FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
  WHERE LEN(TRIM(j.clave))>0
   AND NOT EXISTS(SELECT 1 FROM app.privilegios p WHERE p.clave=j.clave);
  INSERT INTO app.rol_privilegios(rol_id,privilegio_id)
  SELECT DISTINCT @id,p.id
  FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
  JOIN app.privilegios p ON p.clave=j.clave
  WHERE LEN(TRIM(j.clave))>0;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo actualizar rol';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_rol_eliminar
 @id int, @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo eliminar rol';
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF NOT EXISTS(SELECT 1 FROM app.roles WHERE id=@id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol inexistente';
   RETURN;
  END;
  IF app.fn_rol_subconjunto(@id,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol superior fuera de tu autoridad';
   RETURN;
  END;
  DELETE FROM app.roles WHERE id=@id;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo eliminar rol';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_identidades_listar
 @filter nvarchar(120)=N'', @sortColumn nvarchar(32)=N'id',
 @sortDirection varchar(4)='asc', @pageIndex int=0, @pageSize int=10
AS
BEGIN
 SET NOCOUNT ON;
 IF @pageIndex NOT BETWEEN 0 AND 20000000 OR @pageSize NOT BETWEEN 1 AND 100
    OR @sortColumn NOT IN ('id','usuarioId','emisor','sujeto','activo')
    OR @sortDirection NOT IN ('asc','desc')
  THROW 50002, 'Paginación inválida', 1;
 SELECT id,usuario_id AS usuarioId,emisor,sujeto,activo INTO #admin_identidades
 FROM app.identidades_externas
 WHERE @filter=N'' OR CHARINDEX(@filter,CONCAT(id,N' ',usuario_id,N' ',emisor,N' ',sujeto) COLLATE Latin1_General_100_CI_AI)>0;
 SELECT id,usuarioId,emisor,sujeto,activo FROM #admin_identidades
 ORDER BY
  CASE WHEN @sortColumn='id' AND @sortDirection='asc' THEN id END ASC,
  CASE WHEN @sortColumn='id' AND @sortDirection='desc' THEN id END DESC,
  CASE WHEN @sortColumn='usuarioId' AND @sortDirection='asc' THEN usuarioId END ASC,
  CASE WHEN @sortColumn='usuarioId' AND @sortDirection='desc' THEN usuarioId END DESC,
  CASE WHEN @sortColumn='emisor' AND @sortDirection='asc' THEN emisor END ASC,
  CASE WHEN @sortColumn='emisor' AND @sortDirection='desc' THEN emisor END DESC,
  CASE WHEN @sortColumn='sujeto' AND @sortDirection='asc' THEN sujeto END ASC,
  CASE WHEN @sortColumn='sujeto' AND @sortDirection='desc' THEN sujeto END DESC,
  CASE WHEN @sortColumn='activo' AND @sortDirection='asc' THEN CONVERT(int,activo) END ASC,
  CASE WHEN @sortColumn='activo' AND @sortDirection='desc' THEN CONVERT(int,activo) END DESC,
  id ASC
 OFFSET (@pageIndex*@pageSize) ROWS FETCH NEXT @pageSize ROWS ONLY;
 SELECT COUNT(*) AS totalRows FROM #admin_identidades;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_identidades_obtener @id int
AS
BEGIN
 SET NOCOUNT ON;
 SELECT id,usuario_id AS usuarioId,emisor,sujeto,activo
 FROM app.identidades_externas WHERE id=@id;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_identidad_crear
 @usuario_id int, @emisor nvarchar(500), @sujeto nvarchar(255), @activo bit,
 @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT, @id int OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo crear identidad',@id=NULL;
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  IF NOT EXISTS(SELECT 1 FROM app.usuarios WHERE id=@usuario_id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario inexistente';
   RETURN;
  END;
  IF app.fn_usuario_subconjunto(@usuario_id,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario con privilegios superiores';
   RETURN;
  END;
  IF EXISTS(
   SELECT 1 FROM app.identidades_externas
   WHERE emisor=@emisor COLLATE Latin1_General_100_BIN2
    AND sujeto=@sujeto COLLATE Latin1_General_100_BIN2
  )
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad duplicada';
   RETURN;
  END;
  INSERT INTO app.identidades_externas(usuario_id,emisor,sujeto,activo)
  VALUES (@usuario_id,@emisor,@sujeto,@activo);
  SET @id=SCOPE_IDENTITY();
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo crear identidad',@id=NULL;
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_identidad_actualizar
 @id int, @usuario_id int, @emisor nvarchar(500), @sujeto nvarchar(255), @activo bit,
 @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo actualizar identidad';
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  DECLARE @oldUser int;
  SELECT @oldUser=usuario_id FROM app.identidades_externas WHERE id=@id;
  IF @oldUser IS NULL
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad inexistente';
   RETURN;
  END;
  IF NOT EXISTS(SELECT 1 FROM app.usuarios WHERE id=@usuario_id)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario inexistente';
   RETURN;
  END;
  IF app.fn_usuario_subconjunto(@oldUser,@rol_id)=0
   OR app.fn_usuario_subconjunto(@usuario_id,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario con privilegios superiores';
   RETURN;
  END;
  IF EXISTS(
   SELECT 1 FROM app.identidades_externas
   WHERE emisor=@emisor COLLATE Latin1_General_100_BIN2
    AND sujeto=@sujeto COLLATE Latin1_General_100_BIN2
    AND id<>@id
  )
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad duplicada';
   RETURN;
  END;
  UPDATE app.identidades_externas
  SET usuario_id=@usuario_id,emisor=@emisor,sujeto=@sujeto,activo=@activo,actualizado_en=SYSUTCDATETIME()
  WHERE id=@id;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo actualizar identidad';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.admin_identidad_eliminar
 @id int, @actor_id int, @rol_id int, @auth_mode nvarchar(10), @oidc_issuer nvarchar(500),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo eliminar identidad';
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF app.fn_admin_efectivo(@actor_id,@rol_id,@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Autoridad insuficiente';
   RETURN;
  END;
  DECLARE @owner int;
  SELECT @owner=usuario_id FROM app.identidades_externas WHERE id=@id;
  IF @owner IS NULL
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad inexistente';
   RETURN;
  END;
  IF app.fn_usuario_subconjunto(@owner,@rol_id)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario con privilegios superiores';
   RETURN;
  END;
  DELETE FROM app.identidades_externas WHERE id=@id;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo eliminar identidad';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.ops_bootstrap_admin
 @email nvarchar(254), @nombre nvarchar(120), @password_hash nvarchar(255),
 @rol_nombre nvarchar(80), @privilegios_json nvarchar(max),
 @auth_mode nvarchar(10), @oidc_issuer nvarchar(500)=NULL,
 @oidc_emisor nvarchar(500)=NULL, @oidc_sujeto nvarchar(255)=NULL,
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT,
 @usuario_id int OUTPUT, @rol_id int OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo crear administrador',@usuario_id=NULL,@rol_id=NULL;
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF (@oidc_emisor IS NULL AND @oidc_sujeto IS NOT NULL)
   OR (@oidc_emisor IS NOT NULL AND @oidc_sujeto IS NULL)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad OIDC incompleta';
   RETURN;
  END;
  IF @auth_mode=N'oidc' AND (@oidc_emisor IS NULL OR @oidc_issuer IS NULL)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Modo OIDC requiere identidad activa y emisor confiable';
   RETURN;
  END;
  IF @oidc_emisor IS NOT NULL AND (
   LEN(TRIM(@oidc_emisor))=0 OR LEN(TRIM(@oidc_sujeto))=0
  )
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad OIDC inválida';
   RETURN;
  END;
  IF @oidc_issuer IS NOT NULL AND @oidc_emisor IS NOT NULL
   AND @oidc_emisor COLLATE Latin1_General_100_BIN2
    <> @oidc_issuer COLLATE Latin1_General_100_BIN2
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Emisor OIDC no autorizado';
   RETURN;
  END;
  IF EXISTS(SELECT 1 FROM app.usuarios WHERE email=@email)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario existente';
   RETURN;
  END;
  IF NOT EXISTS (
   SELECT 1 FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
   WHERE LEN(TRIM(j.clave))>0 AND j.clave LIKE N'%/api/admin/%'
  )
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol administrador sin permisos efectivos';
   RETURN;
  END;
  IF @oidc_emisor IS NOT NULL AND EXISTS(
   SELECT 1 FROM app.identidades_externas
   WHERE emisor=@oidc_emisor COLLATE Latin1_General_100_BIN2
    AND sujeto=@oidc_sujeto COLLATE Latin1_General_100_BIN2
  )
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad duplicada';
   RETURN;
  END;
  SELECT @rol_id=id FROM app.roles WHERE nombre=@rol_nombre;
  IF @rol_id IS NULL
  BEGIN
   INSERT INTO app.roles(nombre,activo,es_admin) VALUES (@rol_nombre,1,1);
   SET @rol_id=SCOPE_IDENTITY();
  END;
  ELSE IF NOT EXISTS(SELECT 1 FROM app.roles WHERE id=@rol_id AND activo=1 AND es_admin=1)
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Rol existente no es administrador activo';
   RETURN;
  END;
  INSERT INTO app.privilegios(clave)
  SELECT DISTINCT j.clave
  FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
  WHERE LEN(TRIM(j.clave))>0
   AND NOT EXISTS(SELECT 1 FROM app.privilegios p WHERE p.clave=j.clave);
  INSERT INTO app.rol_privilegios(rol_id,privilegio_id)
  SELECT DISTINCT @rol_id,p.id
  FROM OPENJSON(ISNULL(@privilegios_json,N'[]')) WITH (clave nvarchar(160) '$') j
  JOIN app.privilegios p ON p.clave=j.clave
  WHERE LEN(TRIM(j.clave))>0
   AND NOT EXISTS(SELECT 1 FROM app.rol_privilegios rp WHERE rp.rol_id=@rol_id AND rp.privilegio_id=p.id);
  INSERT INTO app.usuarios(email,nombre,password_hash,activo)
  VALUES (@email,@nombre,@password_hash,1);
  SET @usuario_id=SCOPE_IDENTITY();
  INSERT INTO app.usuario_roles(usuario_id,rol_id)
  SELECT DISTINCT @usuario_id,@rol_id
  WHERE NOT EXISTS(SELECT 1 FROM app.usuario_roles WHERE usuario_id=@usuario_id AND rol_id=@rol_id);
  IF @oidc_emisor IS NOT NULL
  BEGIN
   INSERT INTO app.identidades_externas(usuario_id,emisor,sujeto,activo)
   VALUES (@usuario_id,@oidc_emisor,@oidc_sujeto,1);
  END;
  IF app.fn_admin_efectivo_existe(@auth_mode,@oidc_issuer)=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Debe quedar al menos un administrador efectivo activo';
   RETURN;
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo crear administrador',@usuario_id=NULL,@rol_id=NULL;
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.ops_asignar_identidad
 @email nvarchar(254), @emisor nvarchar(500), @sujeto nvarchar(255),
 @auth_mode nvarchar(10), @oidc_issuer nvarchar(500)=NULL,
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT,
 @identidad_id int OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo asignar identidad',@identidad_id=NULL;
 IF @@TRANCOUNT=0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Requiere transacción';
  RETURN;
 END;
 DECLARE @lock int;
 EXEC @lock=sp_getapplock @Resource=N'musunet.admin',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=5000;
 IF @lock<0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Conflicto de concurrencia';
  RETURN;
 END;
 BEGIN TRY
  IF LEN(TRIM(ISNULL(@emisor,N'')))=0 OR LEN(TRIM(ISNULL(@sujeto,N'')))=0
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad OIDC inválida';
   RETURN;
  END;
  IF @auth_mode=N'oidc' AND @oidc_issuer IS NULL
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Emisor OIDC requerido';
   RETURN;
  END;
  IF @oidc_issuer IS NOT NULL
   AND @emisor COLLATE Latin1_General_100_BIN2
    <> @oidc_issuer COLLATE Latin1_General_100_BIN2
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Emisor OIDC no autorizado';
   RETURN;
  END;
  DECLARE @usuario_id int = (SELECT id FROM app.usuarios WHERE email=@email);
  IF @usuario_id IS NULL
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario inexistente';
   RETURN;
  END;
  DECLARE @existingOwner int;
  SELECT @existingOwner=usuario_id, @identidad_id=id
  FROM app.identidades_externas
  WHERE emisor=@emisor COLLATE Latin1_General_100_BIN2
   AND sujeto=@sujeto COLLATE Latin1_General_100_BIN2;
  IF @existingOwner IS NOT NULL AND @existingOwner<>@usuario_id
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Identidad asignada a otro usuario',@identidad_id=NULL;
   RETURN;
  END;
  IF @existingOwner IS NOT NULL
  BEGIN
   UPDATE app.identidades_externas
   SET activo=1,actualizado_en=SYSUTCDATETIME()
   WHERE id=@identidad_id;
  END;
  ELSE
  BEGIN
   INSERT INTO app.identidades_externas(usuario_id,emisor,sujeto,activo)
   VALUES (@usuario_id,@emisor,@sujeto,1);
   SET @identidad_id=SCOPE_IDENTITY();
  END;
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo asignar identidad',@identidad_id=NULL;
 END CATCH;
END;
GO
