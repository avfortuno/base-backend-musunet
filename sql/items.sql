-- Privilegios requeridos para este módulo (no se conceden automáticamente):
-- POST /api/items/table, POST /api/items/crear, POST /api/items/obtener, PUT /api/items/actualizar, DELETE /api/items/eliminar
IF OBJECT_ID(N'app.items',N'U') IS NULL
CREATE TABLE app.items (
 id int IDENTITY(1,1) PRIMARY KEY,
 nombre nvarchar(120) NOT NULL CHECK(LEN(TRIM(nombre))>0)
);
GO
CREATE OR ALTER PROCEDURE app.items_listar
 @filter nvarchar(120)=N'', @sortColumn nvarchar(32)=N'id',
 @sortDirection varchar(4)='asc', @pageIndex int=0, @pageSize int=10
AS
BEGIN
 SET NOCOUNT ON;
 IF @pageIndex NOT BETWEEN 0 AND 20000000 OR @pageSize NOT BETWEEN 1 AND 100
    OR @sortColumn NOT IN ('id','nombre') OR @sortDirection NOT IN ('asc','desc')
    THROW 50001, 'Paginación inválida', 1;

 -- Una misma selección para la página y el total, incluso fuera de rango.
 SELECT i.id,i.nombre INTO #filas
 FROM app.items AS i
 WHERE @filter=N'' OR NOT EXISTS (
   SELECT 1 FROM STRING_SPLIT(@filter,N' ') AS t
   WHERE t.value<>N'' AND CHARINDEX(t.value,CONCAT(i.id,N' ',i.nombre) COLLATE Latin1_General_100_CI_AI)=0
 );
 SELECT id,nombre FROM #filas
 ORDER BY
   CASE WHEN @sortColumn='id' AND @sortDirection='asc' THEN id END ASC,
   CASE WHEN @sortColumn='id' AND @sortDirection='desc' THEN id END DESC,
   CASE WHEN @sortColumn='nombre' AND @sortDirection='asc' THEN nombre END ASC,
   CASE WHEN @sortColumn='nombre' AND @sortDirection='desc' THEN nombre END DESC,
   id ASC
 OFFSET (@pageIndex*@pageSize) ROWS FETCH NEXT @pageSize ROWS ONLY;
 SELECT COUNT(*) AS totalRows FROM #filas;
END;
GO
CREATE OR ALTER PROCEDURE app.items_crear @nombre nvarchar(120)
AS
BEGIN
 SET NOCOUNT ON;
 INSERT app.items(nombre) OUTPUT inserted.id,inserted.nombre VALUES (@nombre);
END;
GO
CREATE OR ALTER PROCEDURE app.items_obtener @id int
AS
BEGIN
 SET NOCOUNT ON;
 SELECT id,nombre FROM app.items WHERE id=@id;
END;
GO
CREATE OR ALTER PROCEDURE app.items_actualizar @id int,@nombre nvarchar(120)
AS
BEGIN
 SET NOCOUNT ON;
 UPDATE app.items SET nombre=@nombre OUTPUT inserted.id,inserted.nombre WHERE id=@id;
END;
GO
CREATE OR ALTER PROCEDURE app.items_eliminar @id int
AS
BEGIN
 SET NOCOUNT ON;
 DELETE FROM app.items OUTPUT deleted.id,deleted.nombre WHERE id=@id;
END;
GO
CREATE OR ALTER PROCEDURE app.items_renombrar
 @id int, @nombre nvarchar(120), @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 UPDATE app.items SET nombre=@nombre WHERE id=@id;
 IF @@ROWCOUNT=0
  SELECT @ok=0,@err=1,@msg=N'Registro inexistente';
 ELSE
  SELECT @ok=1,@err=0,@msg=N'OK';
END;
GO
