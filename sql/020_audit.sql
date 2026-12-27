IF OBJECT_ID(N'app.auditoria',N'U') IS NULL
BEGIN
 CREATE TABLE app.auditoria (
  id bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,
  fecha datetime2 NOT NULL CONSTRAINT DF_auditoria_fecha DEFAULT (SYSUTCDATETIME()),
  actor_id int NULL,
  rol_id int NULL,
  accion nvarchar(100) NOT NULL,
  resultado nvarchar(30) NOT NULL,
  referencia nvarchar(100) NULL,
  CONSTRAINT CK_auditoria_accion CHECK (LEN(TRIM(accion)) > 0),
  CONSTRAINT CK_auditoria_resultado CHECK (LEN(TRIM(resultado)) > 0)
 );
END;
GO
CREATE OR ALTER PROCEDURE app.auditoria_registrar
 @actor_id int=NULL, @rol_id int=NULL,
 @accion nvarchar(100), @resultado nvarchar(30), @referencia nvarchar(100)=NULL,
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'Auditoría inválida';
 IF LEN(TRIM(ISNULL(@accion,N'')))=0 OR LEN(TRIM(ISNULL(@resultado,N'')))=0
  RETURN;
 BEGIN TRY
  INSERT INTO app.auditoria(actor_id,rol_id,accion,resultado,referencia)
  VALUES (@actor_id,@rol_id,@accion,@resultado,@referencia);
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo registrar auditoría';
 END CATCH;
END;
GO
