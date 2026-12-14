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

// ═══ LIBRO POR AÑO ESCOLAR ═══
// Mismo esquema que en Code.Notas.gs: un libro por año calendario, creado
// automáticamente copiando una plantilla vacía. Los años anteriores no se tocan.
// Propiedades necesarias (una sola vez):
//   ATT_LIBRO_2026     → ID del libro actual (el que ya tiene datos)
//   PLANTILLA_ATT      → ID de un libro vacío con la estructura (opcional;
//                        si falta se usa el libro de 2026 como base)
const LIBRO_ATT_2026 = '1_unsXdtPoe3_lqXlV3X3U4VbS9os5_hQMhntIumk-CQ';
const LIBRO_PREFIJO_ATT = 'ATT_LIBRO_';
var _libroAttId = null;

function anioActualAtt_() {
  return Utilities.formatDate(new Date(), 'America/Bogota', 'yyyy');
}

function libroAttId_() {
  if (_libroAttId) return _libroAttId;
  const props = PropertiesService.getScriptProperties();
  const anio = anioActualAtt_();
  let id = props.getProperty(LIBRO_PREFIJO_ATT + anio) || (anio === '2026' ? LIBRO_ATT_2026 : null);
  if (!id) {
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      id = props.getProperty(LIBRO_PREFIJO_ATT + anio);
      if (!id) id = crearLibroAnioAtt_(anio);
    } finally { lock.releaseLock(); }
  }
  _libroAttId = id;
  return id;
}

function crearLibroAnioAtt_(anio) {
  const props = PropertiesService.getScriptProperties();
  const plantillaId = props.getProperty('PLANTILLA_ATT') || LIBRO_ATT_2026;
  const plantilla = DriveApp.getFileById(plantillaId);
  const parents = plantilla.getParents();
  const carpeta = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const copia = plantilla.makeCopy('AsistenciaQM ' + anio, carpeta);
  const id = copia.getId();
  // Salvaguarda: nunca limpiar el libro original ni un libro ya existente.
  if (id === LIBRO_ATT_2026 || id === plantillaId) throw new Error('Copia inválida');
  const ss = SpreadsheetApp.openById(id);
  ss.getSheets().forEach(function (sh) {
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, sh.getLastColumn()).clearContent();
  });
  props.setProperty(LIBRO_PREFIJO_ATT + anio, id);
  return id;
}

function getSS_ATT() { return SpreadsheetApp.openById(libroAttId_()); }

const SH_ATT_STUDENTS   = 'Estudiantes';  // Curso | ID | Nombre | Activo
const SH_ATT_ATTENDANCE = 'Asistencia';   // Curso | Fecha | EstudianteID | Estado
const SH_ATT_LOG        = 'Log';          // Fecha | Accion | Curso | Detalle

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
    .filter(r => String(r[0]).trim() === courseStr && r[3] == true && cleanName(r[2]))
    .map(r => ({ id: r[1], name: cleanName(r[2]) }));
}

function addStudent(course, name) {
  name = cleanName(name);
  if (!name) return { ok: false, error: 'Nombre vacío' };
  const sh = getSS_ATT().getSheetByName(SH_ATT_STUDENTS);
  const id = uid();
  sh.appendRow([course, id, name, true]);
  writeLog('addStudent', course, name);
  return { ok: true, id, name };
}

function addStudents(course, names) {
  const sh = getSS_ATT().getSheetByName(SH_ATT_STUDENTS);
  const added = [];
  names.forEach(name => {
    name = cleanName(name); if (!name) return;
    const id = uid();
    sh.appendRow([course, id, name, true]);
    added.push({ id, name });
    Utilities.sleep(5);
  });
  writeLog('addStudents', course, added.length + ' estudiante(s) importado(s)');
  return { ok: true, added };
}

function removeStudent(course, studentId) {
  const { sh, rows } = sheetRows(SH_ATT_STUDENTS);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] == course && rows[i][1] == studentId) {
      sh.getRange(i+2, 4).setValue(false);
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
