// ══════════════════════════════════════════════════════════════════
// ASISTENCIA·QM — Code.gs
// Google Sheet: https://docs.google.com/spreadsheets/d/1_unsXdtPoe3_lqXlV3X3U4VbS9os5_hQMhntIumk-CQ
//
// Copia de referencia versionada en git del Code.gs real, que vive en el
// proyecto de Apps Script vinculado al Sheet de arriba. Después de editar
// aquí, pega el contenido completo en el editor de Apps Script y despliega
// una NUEVA VERSIÓN (Implementar → Administrar implementaciones → Editar →
// Nueva versión) — guardar el script no actualiza la URL en producción.
//
// Cambio respecto a la versión anterior: log de auditoría simple (hoja Log),
// igual que en Code.Notas.gs, escrito en altas/bajas de estudiante y en
// cada marcado de asistencia.
//
// Nota: este backend no necesita una lista dinámica de cursos porque nunca
// validó COURSES_ATT contra nada — ya acepta cualquier código de curso que
// reciba. Los cursos se administran únicamente desde Code.Notas.gs.
// ══════════════════════════════════════════════════════════════════

// La contraseña NO va escrita aquí (este archivo está en un repositorio
// público). Se guarda en Apps Script → Configuración del proyecto →
// Propiedades del script, con el nombre PASSWORD. Si falta, todo responde
// error 'auth' (nunca se acepta una contraseña vacía).
// Usa la MISMA contraseña que Notas.
const PASSWORD_ATT = PropertiesService.getScriptProperties().getProperty('PASSWORD') || '';

// ════════════════════════════════════════════════════════════════
// LIBRO DEL AÑO — un solo Google Sheets por año con notas y asistencia
// (igual en Code.Notas.gs, Code.Asistencia.gs y Code.Consulta.gs)
//
// · Hasta 2026 se usan los dos archivos de siempre (Notas y Asistencia).
// · Desde 2027, cada año tiene un solo archivo «GestiónQM <año>», en la misma
//   carpeta de Drive que el archivo de Notas. Lo crea el primer uso del año
//   (Notas o Asistencia) con todas sus hojas; copia los cursos y colores del
//   año anterior y empieza sin estudiantes. Los años anteriores no se tocan.
// · En el libro del año hay UNA sola lista de estudiantes (hoja Estudiantes)
//   para notas y asistencia: mismo ID y un código único por estudiante.
// · Los tres proyectos encuentran el archivo por su nombre y guardan su ID en
//   sus Propiedades del script (LIBRO_<año>).
// · Propiedad opcional ANIO_ACTIVO (p. ej. 2026): obliga a seguir usando ese
//   año, por ejemplo para cerrar notas en enero. Debe ponerse en los tres
//   proyectos.
// ════════════════════════════════════════════════════════════════
const PRIMER_ANIO_LIBRO_UNICO = 2027;
const ID_NOTAS_HASTA_2026 = '1FzUF-Rnu_6RB3exJXbtTS3QHyMGz-59vhomP3EXSyGE';
const ID_ASISTENCIA_HASTA_2026 = '1_unsXdtPoe3_lqXlV3X3U4VbS9os5_hQMhntIumk-CQ';
const PREFIJO_NOMBRE_LIBRO = 'GestiónQM ';

const HOJAS_LIBRO_ANUAL = {
  // Notas
  'Estudiantes': ['Curso','ID','Nombre','Código','Activo'],
  'Notas':       ['Curso','Periodo','Componente','ItemID','EstudianteID','Nota'],
  'Especiales':  ['Curso','Periodo','ID','Nombre','Peso','PesoAct','PesoFinal'],
  'Config':      ['Curso','PeriodoActivo','Color','Activo'],
  'Pesos':       ['Curso','Periodo','PesoAct','PesoAuto','PesoCoeval','PesoFinal'],
  'Log':         ['Fecha','Accion','Curso','Detalle'],
  // Asistencia: usa la misma lista Estudiantes (mismo ID y código por estudiante)
  'Asistencia':        ['Curso','Fecha','EstudianteID','Estado'],
  'Asist_Log':         ['Fecha','Accion','Curso','Detalle']
};

// ── Código único del estudiante (como en HBMol) ──
// 6 caracteres sin letras que se confunden (0/O, 1/I/L), únicos en el libro y
// sin el curso ni un consecutivo, para que no se puedan adivinar en el portal.
// Se asigna solo cuando el docente no escribe uno.
const ALFABETO_CODIGO_QM = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function codigoUnicoQM_(usados) {
  for (let intento = 0; intento < 200; intento++) {
    const hex = Utilities.getUuid().replace(/-/g, '');
    let c = '';
    for (let i = 0; i < hex.length && c.length < 6; i += 2) {
      const b = parseInt(hex.substr(i, 2), 16);
      if (b < 248) c += ALFABETO_CODIGO_QM.charAt(b % 31);   // 248 = 8 × 31: sin sesgo
    }
    if (c.length === 6 && !usados.has(c.toLowerCase())) { usados.add(c.toLowerCase()); return c; }
  }
  throw new Error('No se pudo generar un código único');
}
function claveNombreQM_(n) {
  return String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function anioLibro_() {
  const forzado = Number(PropertiesService.getScriptProperties().getProperty('ANIO_ACTIVO') || 0);
  return forzado || Number(Utilities.formatDate(new Date(), 'America/Bogota', 'yyyy'));
}
function usaLibroUnico_() { return anioLibro_() >= PRIMER_ANIO_LIBRO_UNICO; }

// ID del archivo del año. crear=false (Consulta) devuelve null si aún no existe.
var _idLibroAnio = {};
function idLibroAnio_(anio, crear) {
  if (_idLibroAnio[anio]) return _idLibroAnio[anio];
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('LIBRO_' + anio) || buscarLibroAnio_(anio);
  if (!id && crear) {
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try { id = buscarLibroAnio_(anio) || crearLibroAnio_(anio); }
    finally { lock.releaseLock(); }
  }
  if (id) { props.setProperty('LIBRO_' + anio, id); _idLibroAnio[anio] = id; }
  return id || null;
}

// Busca «GestiónQM <año>» en Drive. Si hubiera dos (Notas y Asistencia
// crearon a la vez), se usa siempre el más antiguo.
function buscarLibroAnio_(anio) {
  const it = DriveApp.getFilesByName(PREFIJO_NOMBRE_LIBRO + anio);
  let mejor = null;
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed && f.isTrashed()) continue;
    if (!mejor || f.getDateCreated() < mejor.getDateCreated()) mejor = f;
  }
  return mejor ? mejor.getId() : null;
}

function crearLibroAnio_(anio) {
  const ss = SpreadsheetApp.create(PREFIJO_NOMBRE_LIBRO + anio);
  // Misma carpeta que el archivo de Notas de siempre
  try {
    const padres = DriveApp.getFileById(ID_NOTAS_HASTA_2026).getParents();
    if (padres.hasNext()) DriveApp.getFileById(ss.getId()).moveTo(padres.next());
  } catch (e) { /* queda en Mi unidad */ }
  Object.keys(HOJAS_LIBRO_ANUAL).forEach(function (nombre) {
    const enc = HOJAS_LIBRO_ANUAL[nombre];
    const sh = ss.insertSheet(nombre);
    sh.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight('bold').setBackground('#0f2027').setFontColor('white');
    sh.setFrozenRows(1);
  });
  ss.getSheets().forEach(function (sh) { if (!HOJAS_LIBRO_ANUAL[sh.getName()]) ss.deleteSheet(sh); });
  // Cursos y colores del año anterior (todos vuelven al periodo 1)
  try {
    const idPrevio = (anio - 1) >= PRIMER_ANIO_LIBRO_UNICO ? buscarLibroAnio_(anio - 1) : ID_NOTAS_HASTA_2026;
    const cfgPrevia = idPrevio ? SpreadsheetApp.openById(idPrevio).getSheetByName('Config') : null;
    if (cfgPrevia && cfgPrevia.getLastRow() > 1) {
      const filas = cfgPrevia.getRange(2, 1, cfgPrevia.getLastRow() - 1, 4).getValues()
        .filter(function (r) { return String(r[0]).trim() !== ''; })
        .map(function (r) { return [String(r[0]).trim(), 1, r[2] || '#1a3d6b', r[3] !== false]; });
      if (filas.length) ss.getSheetByName('Config').getRange(2, 1, filas.length, 4).setValues(filas);
    }
  } catch (e) { /* sin cursos copiados: se crean en la app */ }
  ss.getSheetByName('Log').appendRow([new Date(), 'libro_creado', '', 'Libro del año ' + anio]);
  return ss.getId();
}

var _ssAtt = null;
function getSS_ATT() {
  if (_ssAtt) return _ssAtt;
  _ssAtt = SpreadsheetApp.openById(usaLibroUnico_() ? idLibroAnio_(anioLibro_(), true) : ID_ASISTENCIA_HASTA_2026);
  return _ssAtt;
}

// En el libro único del año, Asistencia usa la misma lista Estudiantes de Notas
// (Curso | ID | Nombre | Código | Activo) y su Log se llama Asist_Log.
const LISTA_UNICA       = usaLibroUnico_();
const SH_ATT_STUDENTS   = 'Estudiantes';                                           // Curso | ID | Nombre | [Código] | Activo
const COL_ACTIVO        = LISTA_UNICA ? 4 : 3;                                     // índice de la columna Activo
const SH_ATT_ATTENDANCE = 'Asistencia';                                            // Curso | Fecha | EstudianteID | Estado
const SH_ATT_LOG        = usaLibroUnico_() ? 'Asist_Log' : 'Log';                  // Fecha | Accion | Curso | Detalle

// ════════════════════════════════════════════════════════════════
// SETUP — ejecutar solo una vez
// ════════════════════════════════════════════════════════════════
function setup() {
  const ss = getSS_ATT();

  function ensure(name, headers) {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1,1,1,headers.length).setValues([headers]);
      sh.setFrozenRows(1);
      sh.getRange(1,1,1,headers.length)
        .setFontWeight('bold').setBackground('#0f2027').setFontColor('white');
    }
    return sh;
  }

  ensure(SH_ATT_STUDENTS,   ['Curso','ID','Nombre','Activo']);
  ensure(SH_ATT_ATTENDANCE, ['Curso','Fecha','EstudianteID','Estado']);
  ensure(SH_ATT_LOG,        ['Fecha','Accion','Curso','Detalle']);

  Logger.log('Setup de Asistencia completado.');
}

// ════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════
function jsonOut(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
function sheetRows(name) {
  const sh = getSS_ATT().getSheetByName(name);
  return { sh, rows: sh.getDataRange().getValues().slice(1) };
}
function uid() {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
}

function writeLog(action, course, detail) {
  try {
    const sh = getSS_ATT().getSheetByName(SH_ATT_LOG);
    if (!sh) return;
    sh.appendRow([new Date(), action, course || '', detail || '']);
  } catch(e) { /* no interrumpir la operación principal */ }
}

// ════════════════════════════════════════════════════════════════
// ROUTER
// ════════════════════════════════════════════════════════════════
function doGet(e) {
  const p = e.parameter;
  if (!PASSWORD_ATT || p.pwd !== PASSWORD_ATT) return jsonOut({ error: 'auth' });
  try {
    if (p.action === 'getStudents')        return jsonOut(getStudents(p.course));
    if (p.action === 'getAllAttendance')    return jsonOut(getAllAttendance(p.course));
    if (p.action === 'getAttendance')      return jsonOut(getAttendance(p.course, p.date));
    if (p.action === 'getAttendanceDate')  return jsonOut(getAttendanceDate(p.course, p.date));
    if (p.action === 'getAttInit')         return jsonOut(getAttInit(p.course, p.date));
    if (p.action === 'debug')              return jsonOut(debugSheet(p.course));
    return jsonOut({ error: 'unknown' });
  } catch(e) { return jsonOut({ error: e.message }); }
}

// Diagnóstico: primeras 5 filas crudas de asistencia para un curso
function debugSheet(course) {
  const { rows } = sheetRows(SH_ATT_ATTENDANCE);
  const courseStr = String(course).trim();
  const all = rows.filter(r => String(r[0]).trim() === courseStr);
  const sample = all.slice(0, 3).map(r => ({
    col0: String(r[0]),
    col0type: typeof r[0],
    col1isDate: r[1] instanceof Date,
    col1type: typeof r[1],
    col1raw: JSON.stringify(r[1]),
    col1norm: normDate(r[1]),
    col2: String(r[2]),
    col3: r[3]
  }));
  const attResult = getAllAttendance(course);
  const attKeys = Object.keys(attResult).slice(0, 5);
  return {
    totalRows: rows.length,
    matching: all.length,
    sample,
    courseStr,
    allAttKeys: attKeys,
    allAttCount: Object.keys(attResult).length
  };
}

function doPost(e) {
  const b = JSON.parse(e.postData.contents);
  if (!PASSWORD_ATT || b.pwd !== PASSWORD_ATT) return jsonOut({ error: 'auth' });
  try {
    if (b.action === 'addStudent')      return jsonOut(addStudent(b.course, b.name));
    if (b.action === 'addStudents')     return jsonOut(addStudents(b.course, b.names));
    if (b.action === 'removeStudent')   return jsonOut(removeStudent(b.course, b.studentId));
    if (b.action === 'updateStudent')   return jsonOut(updateStudent(b.course, b.studentId, b.name));
    if (b.action === 'markAttendance')  return jsonOut(markAttendance(b.course, b.date, b.studentId, b.status));
    if (b.action === 'markAll')         return jsonOut(markAll(b.course, b.date, b.records));
    return jsonOut({ error: 'unknown' });
  } catch(e) { return jsonOut({ error: e.message }); }
}

// ════════════════════════════════════════════════════════════════
// STUDENTS
// ════════════════════════════════════════════════════════════════

// Normaliza fecha a string YYYY-MM-DD — versión infalible
function normDate(d) {
  if (!d && d !== 0) return '';
  if (typeof d === 'object') {
    try {
      return Utilities.formatDate(d, 'America/Bogota', 'yyyy-MM-dd');
    } catch(e1) {
      try {
        var iso = JSON.stringify(d).replace(/"/g, '');
        if (iso && iso.indexOf('T') !== -1) return iso.substring(0, 10);
        if (/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso.substring(0, 10);
      } catch(e2) {}
    }
  }
  if (typeof d === 'number') {
    try {
      var dt = new Date(Math.round((d - 25569) * 86400 * 1000));
      return Utilities.formatDate(dt, 'America/Bogota', 'yyyy-MM-dd');
    } catch(e) {}
  }
  var s = String(d).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
  if (s.indexOf('T') !== -1) return s.split('T')[0].substring(0, 10);
  var meses = {Jan:'01',Feb:'02',Mar:'03',Apr:'04',May:'05',Jun:'06',
               Jul:'07',Aug:'08',Sep:'09',Oct:'10',Nov:'11',Dec:'12'};
  var m1 = s.match(/(\w{3})\s+(\d{1,2})\s+(\d{4})/);
  if (m1 && meses[m1[1]]) return m1[3] + '-' + meses[m1[1]] + '-' + m1[2].padStart(2,'0');
  var m2 = s.match(/(\w{3})\s+(\d{1,2})/);
  if (m2 && meses[m2[1]]) {
    var y = new Date().getFullYear();
    return y + '-' + meses[m2[1]] + '-' + m2[2].padStart(2,'0');
  }
  return '';
}

// Trim que también quita espacios "invisibles" (NBSP y afines) que
// String.trim() no elimina — una línea pegada desde Excel/Word que se ve
// vacía pero trae uno de estos caracteres pasaba el chequeo !name y
// quedaba como estudiante "activo" sin nombre visible en la lista.
function cleanName(s) {
  return String(s == null ? '' : s).replace(/^[\s\u00A0\u200B\uFEFF]+|[\s\u00A0\u200B\uFEFF]+$/g, '');
}

// Nota: getStudents() es de SOLO LECTURA a propósito. Una versión anterior
// intentaba "autodesactivar" filas fantasma (activas pero sin nombre)
// escribiendo Activo=false aquí mismo — pero esta función se llama
// constantemente (cada carga de la lista de asistencia), y una escritura
// disparada por una simple lectura es peligrosa: si el índice de fila no
// coincidía exactamente con la fila real (por cualquier desajuste en la
// hoja), la escritura podía caer sobre la fila de al lado y desactivar a
// un estudiante real con nombre válido. Filtrar sin escribir logra el
// mismo resultado visible (la fila fantasma no aparece en la lista) sin
// ese riesgo — las filas fantasma quedan en la hoja pero invisibles para
// la app; si quieres limpiarlas de verdad, hazlo a mano desde el Sheet.
function getStudents(course) {
  const { rows } = sheetRows(SH_ATT_STUDENTS);
  const courseStr = String(course).trim();
  return rows
    .filter(r => String(r[0]).trim() === courseStr && r[COL_ACTIVO] == true && cleanName(r[2]))
    .map(r => LISTA_UNICA ? { id: r[1], name: cleanName(r[2]), code: String(r[3] || '') } : { id: r[1], name: cleanName(r[2]) });
}

// Lista única: no se repite un estudiante que ya está en el curso (pudo cargarse
// desde Notas) y cada nuevo recibe su código único.
function filaNuevaEstudiante_(course, name, existentes, usados) {
  if (!LISTA_UNICA) return { fila: [course, uid(), name, true] };
  const ya = existentes.find(r => String(r[0]).trim() === String(course).trim() && r[4] == true && claveNombreQM_(r[2]) === claveNombreQM_(name));
  if (ya) return { existente: { id: ya[1], name: cleanName(ya[2]), code: String(ya[3] || '') } };
  return { fila: [course, uid(), name, codigoUnicoQM_(usados), true] };
}
function codigosUsados_(rows) { return new Set(rows.filter(r => r[3]).map(r => String(r[3]).trim().toLowerCase())); }

function addStudent(course, name) {
  name = cleanName(name);
  if (!name) return { ok: false, error: 'Nombre vacío' };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = getSS_ATT().getSheetByName(SH_ATT_STUDENTS);
    const rows = sh.getDataRange().getValues().slice(1);
    const n = filaNuevaEstudiante_(course, name, rows, codigosUsados_(rows));
    if (n.existente) return { ok: true, id: n.existente.id, name: n.existente.name, existente: true };
    sh.appendRow(n.fila);
    writeLog('addStudent', course, name);
    return { ok: true, id: n.fila[1], name };
  } finally { lock.releaseLock(); }
}

function addStudents(course, names) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  const added = [];
  try {
    const sh = getSS_ATT().getSheetByName(SH_ATT_STUDENTS);
    const rows = sh.getDataRange().getValues().slice(1);
    const usados = codigosUsados_(rows);
    names.forEach(name => {
      name = cleanName(name); if (!name) return;
      const n = filaNuevaEstudiante_(course, name, rows, usados);
      if (n.existente) return;
      sh.appendRow(n.fila); rows.push(n.fila);
      added.push({ id: n.fila[1], name });
      Utilities.sleep(5);
    });
  } finally { lock.releaseLock(); }
  writeLog('addStudents', course, added.length + ' estudiante(s) importado(s)');
  return { ok: true, added };
}

function removeStudent(course, studentId) {
  const { sh, rows } = sheetRows(SH_ATT_STUDENTS);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] == course && rows[i][1] == studentId) {
      sh.getRange(i+2, COL_ACTIVO + 1).setValue(false);
      writeLog('removeStudent', course, 'Estudiante ' + rows[i][2] + ' retirado');
      return { ok: true };
    }
  }
  return { ok: false };
}

function updateStudent(course, studentId, name) {
  name = cleanName(name);
  if (!name) return { ok: false, error: 'Nombre vacío' };
  const { sh, rows } = sheetRows(SH_ATT_STUDENTS);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] == course && rows[i][1] == studentId) {
      sh.getRange(i+2, 3).setValue(name);
      writeLog('updateStudent', course, 'Estudiante renombrado: ' + rows[i][2] + ' → ' + name);
      return { ok: true, name };
    }
  }
  return { ok: false };
}

// ════════════════════════════════════════════════════════════════
// ATTENDANCE
// ════════════════════════════════════════════════════════════════
// La columna de fecha suele volver de la hoja como objeto Date, así que
// compararla con '==' contra el string YYYY-MM-DD nunca coincidía y la
// sesión se mostraba en blanco al cambiar de fecha. Se normaliza igual que
// getAttendanceDate.
function getAttendance(course, date) {
  return getAttendanceDate(course, date);
}

function getAttendanceDate(course, date) {
  date = normDate(date);
  if (!course || !date) return {};
  const { rows } = sheetRows(SH_ATT_ATTENDANCE);
  const result = {};
  rows
    .filter(r => String(r[0]) === String(course) && normDate(r[1]) === date)
    .forEach(r => { if (r[2] && r[3]) result[String(r[2])] = String(r[3]); });
  return result;
}

function getAttInit(course, date) {
  date = normDate(date);
  return {
    students: getStudents(course),
    dayAtt:   getAttendanceDate(course, date)
  };
}

function getAllAttendance(course) {
  const { rows } = sheetRows(SH_ATT_ATTENDANCE);
  const result = {};
  const courseStr = String(course).trim();
  rows.filter(r => String(r[0]).trim() === courseStr).forEach(r => {
    const date = normDate(r[1]);
    if (!date) return;
    if (!result[date]) result[date] = {};
    result[date][String(r[2])] = r[3];
  });
  return result;
}

// LockService: sin esto, dos marcaciones casi simultáneas para el mismo
// curso/fecha/estudiante (dos pestañas, dos docentes) pueden leer el mismo
// estado "sin fila todavía" antes de que la otra escriba, y ambas terminan
// haciendo appendRow — dos filas duplicadas para el mismo estudiante ese
// día, igual al riesgo que ya se blindó en Code.Notas.gs para estudiantes.
function markAttendance(course, date, studentId, status) {
  date = normDate(date);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const { sh, rows } = sheetRows(SH_ATT_ATTENDANCE);
    for (let i = 0; i < rows.length; i++) {
      if (rows[i][0]==course && normDate(rows[i][1])==date && rows[i][2]==studentId) {
        if (!status) sh.deleteRow(i+2);
        else sh.getRange(i+2, 4).setValue(status);
        return { ok: true };
      }
    }
    if (status) sh.appendRow([course, date, studentId, status]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// Guarda de una sola vez el estado de varios estudiantes para una fecha
// (usado por "Marcar todos" y por el botón 💾 Guardar). Todo ocurre dentro
// de un solo lock y con una sola lectura de la hoja: antes se llamaba a
// markAttendance() por estudiante, lo que releía la hoja completa N veces y
// podía superar el tiempo de espera del navegador, dejando celdas sin guardar.
// status vacío = borrar la marca. Si existen filas duplicadas de un mismo
// estudiante/fecha (de versiones anteriores), se deja solo una.
function markAll(course, date, records) {
  date = normDate(date);
  if (!course || !date || !Array.isArray(records)) return { ok:false, error:'invalid' };
  const courseStr = String(course);
  const wanted = {};
  records.forEach(r => { if (r && r.studentId) wanted[String(r.studentId)] = r.status ? String(r.status) : ''; });

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const { sh, rows } = sheetRows(SH_ATT_ATTENDANCE);
    const existing = {};
    rows.forEach((r, i) => {
      if (String(r[0]) === courseStr && normDate(r[1]) === date) {
        const sid = String(r[2]);
        if (wanted.hasOwnProperty(sid)) (existing[sid] = existing[sid] || []).push(i + 2);
      }
    });
    const toDelete = [], toAppend = [];
    Object.keys(wanted).forEach(sid => {
      const st = wanted[sid];
      const rowNums = existing[sid] || [];
      if (!st) { rowNums.forEach(n => toDelete.push(n)); return; }
      if (rowNums.length) {
        const keep = rowNums[rowNums.length - 1];
        if (String(rows[keep - 2][3]) !== st) sh.getRange(keep, 4).setValue(st);
        rowNums.slice(0, -1).forEach(n => toDelete.push(n));
      } else {
        toAppend.push([course, date, sid, st]);
      }
    });
    toDelete.sort((a, b) => b - a).forEach(n => sh.deleteRow(n));
    if (toAppend.length) sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, 4).setValues(toAppend);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  writeLog('markAll', course, records.length + ' registro(s) · ' + date);
  return { ok: true, saved: Object.keys(wanted).length };
}
