# gestionqm
plataforma para notas y asistencia


## Un archivo de Google Sheets por año (desde 2027)

- Hasta 2026, Notas y Asistencia usan sus dos archivos de siempre.
- Desde 2027, el primer uso de cada año crea solo **«GestiónQM <año>»** en la misma carpeta de Drive del archivo de Notas, con todas las hojas de notas y de asistencia (`Asist_Estudiantes`, `Asistencia`, `Asist_Log`). Copia los cursos y colores del año anterior y empieza sin estudiantes. Los años anteriores no se tocan.
- Los tres proyectos de Apps Script (Notas, Asistencia y Consulta) encuentran ese archivo por su nombre. No renombres ni muevas a la papelera el archivo del año.
- Propiedad opcional `ANIO_ACTIVO` (por ejemplo `2026`) en los tres proyectos: obliga a seguir usando ese año, por ejemplo para cerrar notas en enero.
- Al pegar el código nuevo, Google pide autorizar el acceso a Drive (para crear el archivo del año). Autorízalo y publica una nueva versión en cada proyecto.
