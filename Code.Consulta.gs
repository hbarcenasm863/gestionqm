// ══════════════════════════════════════════════════════════════════
// CONSULTA·QM — Code.gs
//
// Portal público de consulta de notas (sin contraseña, por código de
// estudiante). Este archivo se guarda aquí para tener control de
// versiones del backend real — hasta ahora solo vivía pegado en el
// editor de Apps Script, sin historial ni forma de revertir un cambio.
//
// Para desplegar un cambio de este archivo: pégalo completo en
// Extensiones → Apps Script del proyecto de Consulta y vuelve a
// "Implementar → Gestionar implementaciones → editar → Nueva versión".
// ══════════════════════════════════════════════════════════════════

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

// Libro de notas del año (null si el año nuevo aún no tiene libro).
function _libroNotas() {
  const id = usaLibroUnico_() ? idLibroAnio_(anioLibro_(), false) : ID_NOTAS_HASTA_2026;
  return id ? SpreadsheetApp.openById(id) : null;
}

// Respaldo solo por si la hoja Config no existe todavía (instalación nueva).
// En uso normal, los cursos válidos se leen en vivo de Config (ver
// _getCursosActivos) para no quedar desactualizados frente a Code.Notas.gs,
// que administra cursos dinámicamente (addCourse/removeCourse).
const _CURSOS_SEED = ['1004','1005','1006','1101','1102','1103','1104'];

const _SH_STU     = 'Estudiantes';
const _SH_GRD     = 'Notas';
const _SH_SP      = 'Especiales';
const _SH_CFG     = 'Config';
const _SH_WEIGHTS = 'Pesos';

// Asistencia: hasta 2026 en su propio libro, con su propia lista (se cruza por
// nombre); desde 2027 en el libro único del año, con la misma lista y el mismo
// ID de Notas.

// Protección del portal (igual que en HBMol): 30 códigos fallidos en 10 minutos
// bloquean el portal 10 minutos. Un código inexistente y el portal bloqueado
// responden igual, para que nadie pueda saber cuándo acertó.
const CONS_MAX_FALLOS = 30;
const CONS_VENTANA_S  = 600;
const CONS_BLOQUEO_S  = 600;

// Nombre abreviado: el portal no muestra el nombre completo del estudiante.
function _nombreAbreviado(nombre) {
  const n = String(nombre || '').replace(/\s+/g, ' ').trim();
  if (n.indexOf(',') >= 0) {                       // "APELLIDOS, Nombres"
    const partes = n.split(',');
    const ap = partes[0].trim();
    return partes[1].trim() + (ap ? ' ' + ap.charAt(0).toUpperCase() + '.' : '');
  }
  const p = n.split(' ');
  return p.length > 1 ? p[0] + ' ' + p[p.length - 1].charAt(0).toUpperCase() + '.' : n;
}

function _claveNombre(n) {
  return String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}

// Conteo de asistencia del año: asistencias, inasistencias, retardos,
// evasiones y justificadas. null si no se puede cruzar el nombre con seguridad.
function _asistenciaDelAnio(curso, nombre, studentId) {
  try {
    const unico = usaLibroUnico_();
    const idLibro = unico ? idLibroAnio_(anioLibro_(), false) : ID_ASISTENCIA_HASTA_2026;
    if (!idLibro) return null;
    const ss = SpreadsheetApp.openById(idLibro);
    const attSh = ss.getSheetByName('Asistencia');
    if (!attSh) return null;
    let id;
    if (unico) {
      id = String(studentId);          // lista única: el mismo ID de Notas
    } else {
      // Hasta 2026 Asistencia tiene su propia lista: se cruza por nombre dentro del curso.
      const stuSh = ss.getSheetByName('Estudiantes');
      if (!stuSh) return null;
      const clave = _claveNombre(nombre);
      const coinciden = stuSh.getDataRange().getValues().slice(1)
        .filter(r => String(r[0]).trim() === curso && r[3] == true && _claveNombre(r[2]) === clave);
      if (coinciden.length !== 1) return null;   // sin cruce seguro, mejor no mostrar
      id = String(coinciden[0][1]);
    }
    const c = { clases: 0, asistencias: 0, inasistencias: 0, retardos: 0, evasiones: 0, justificadas: 0 };
    attSh.getDataRange().getValues().slice(1).forEach(r => {
      if (String(r[0]).trim() !== curso || String(r[2]) !== id || !r[3]) return;
      c.clases++;
      const e = String(r[3]);
      if (e === 'P') c.asistencias++; else if (e === 'A') c.inasistencias++;
      else if (e === 'T') c.retardos++; else if (e === 'E') c.evasiones++; else if (e === 'J') c.justificadas++;
    });
    return c;
  } catch (e) { return null; }
}

function doGet(e) {
  return HtmlService
    .createHtmlOutput(buildHTML())
    .setTitle('Consulta de Notas · Química')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Cursos activos según la hoja Config (misma hoja que administra
// Code.Notas.gs con addCourse/removeCourse) — así un curso nuevo queda
// consultable de inmediato y uno desactivado deja de estarlo, sin tener
// que editar este archivo a mano.
function _getCursosActivos(ss) {
  const cfgSh = ss.getSheetByName(_SH_CFG);
  if (!cfgSh) return _CURSOS_SEED;
  const rows = cfgSh.getDataRange().getValues().slice(1);
  const cursos = rows
    .filter(r => r[0] !== '' && r[3] !== false)
    .map(r => String(r[0]).trim());
  return cursos.length ? cursos : _CURSOS_SEED;
}

// 'NE' (No Entregó) cuenta como 0 en cualquier suma ponderada — ver nota en
// consultarEstudiante(). Mismo helper que gnum() en Code.Notas.gs/index.html.
// Las notas van a un decimal SIN aproximar (decisión del colegio): 2.96 → 2.9.
// El +1e-7 evita que errores de coma flotante (8.9999999/3) bajen una décima.
function notaUnDecimalC_(x) { return Math.floor(x * 10 + 1e-7) / 10; }

function _gnum(v) {
  return v === 'NE' ? 0 : v;
}

// Pesos guardados por el docente con "Editar pesos" (hoja Pesos) para este
// curso/periodo, o null si nunca se personalizaron (queda el reparto por
// defecto). Misma hoja/columnas que getWeights() en Code.Notas.gs.
function _getWeights(ss, curso, period) {
  const sh = ss.getSheetByName(_SH_WEIGHTS);
  if (!sh) return null;
  const rows = sh.getDataRange().getValues().slice(1);
  const row  = rows.find(r => r[0].toString()===curso && +r[1]===period);
  if (!row) return null;
  return { actividades:+row[2], autoeval:+row[3], coeval:+row[4], final:+row[5] };
}

// ✅ FIX: antes ignoraba por completo los pesos personalizados con "Editar
// pesos" y asumía Autoeval/Coeval fijos en 5%/5% — si el docente los había
// cambiado, la definitiva que veía el estudiante aquí no coincidía con la
// que calcula Code.Notas.gs/index.html para el mismo curso/periodo. Ahora
// usa baseW (leído de la hoja Pesos) cuando existe, igual que computeWeights()
// en Code.Notas.gs; solo recurre al reparto 60/30 por defecto cuando nunca
// se guardaron pesos personalizados para ese curso/periodo.
function _calcPesos(specials, baseW) {
  if (baseW && baseW.actividades != null) {
    return { actividades: baseW.actividades, autoeval: baseW.autoeval, coeval: baseW.coeval, final: baseW.final };
  }
  let pesoAct = null, pesoFin = null;
  for (let i = specials.length-1; i >= 0; i--) {
    if (specials[i].pesoAct != null && specials[i].pesoFinal != null) {
      pesoAct = specials[i].pesoAct;
      pesoFin = specials[i].pesoFinal;
      break;
    }
  }
  if (pesoAct === null || pesoFin === null) {
    const sp  = Math.round(specials.reduce((s,e)=>s+e.weight,0)*10)/10;
    const fA  = Math.min(sp,60), fF = Math.max(0,sp-60);
    pesoAct = Math.round((60-fA)*10)/10;
    pesoFin = Math.round((30-fF)*10)/10;
  }
  return { actividades: pesoAct, autoeval: 5, coeval: 5, final: pesoFin };
}

function consultarEstudiante(code) {
  if (!code || !code.toString().trim()) return { error: 'empty' };
  code = code.toString().replace(/\s+/g, '');
  const cache = CacheService.getScriptCache();
  if (cache.get('cons_bloqueo')) return { error: 'notfound' };
  const r = _consultarEstudiante(code);
  if (r && r.error === 'notfound') {
    const fallos = Number(cache.get('cons_fallos') || 0) + 1;
    if (fallos >= CONS_MAX_FALLOS) { cache.put('cons_bloqueo', '1', CONS_BLOQUEO_S); cache.remove('cons_fallos'); }
    else cache.put('cons_fallos', String(fallos), CONS_VENTANA_S);
  }
  return r;
}

function _consultarEstudiante(code) {

  const ss = _libroNotas();
  if (!ss) return { error: 'notfound' };

  const stuSh = ss.getSheetByName(_SH_STU);
  if (!stuSh) return { error: 'config' };
  const stuRows = stuSh.getDataRange().getValues().slice(1);
  const cursosActivos = _getCursosActivos(ss);

  // ✅ FIX: busca en TODOS los cursos válidos, no en el derivado del código.
  // Esto permite que estudiantes trasladados conserven su código original.
  const match = stuRows.find(r =>
    cursosActivos.includes(r[0].toString().trim()) &&
    r[4] == true &&
    r[3].toString().trim().toLowerCase() === code.toLowerCase()
  );
  if (!match) return { error: 'notfound' };

  const curso     = match[0].toString(); // curso real según el registro
  const studentId = match[1];
  const nombre    = match[2];

  const cfgSh   = ss.getSheetByName(_SH_CFG);
  const cfgRows = cfgSh ? cfgSh.getDataRange().getValues().slice(1) : [];
  const cfgRow  = cfgRows.find(r => r[0].toString() === curso);
  const activePeriod = cfgRow ? +cfgRow[1] : 1;

  const spSh  = ss.getSheetByName(_SH_SP);
  const grdSh = ss.getSheetByName(_SH_GRD);
  const allGrd = grdSh ? grdSh.getDataRange().getValues().slice(1)
    .filter(r => r[0].toString()===curso) : [];

  const periodosSet = new Set(allGrd.filter(r=>r[4]===studentId).map(r=>+r[1]));
  periodosSet.add(activePeriod);

  const periodosData = [];

  [1,2,3].forEach(period => {
    if (!periodosSet.has(period)) return;

    const spRows = spSh ? spSh.getDataRange().getValues().slice(1)
      .filter(r => r[0].toString()===curso && +r[1]===period)
      .map(r => ({
        id:String(r[2]), name:String(r[3]), weight:+r[4],
        pesoAct:   (r[5]!==''&&r[5]!==undefined&&r[5]!==null) ? +r[5] : null,
        pesoFinal: (r[6]!==''&&r[6]!==undefined&&r[6]!==null) ? +r[6] : null
      })) : [];
    const baseW   = _getWeights(ss, curso, period);
    const weights = _calcPesos(spRows, baseW);

    const grdRows = allGrd.filter(r => +r[1]===period);

    const actNames = [];
    const actSeen = new Set();
    grdRows.filter(r=>r[2]==='actividad').forEach(r=>{
      const n = String(r[3]);
      if (!actSeen.has(n) && n !== '__col__') { actSeen.add(n); actNames.push(n); }
    });

    // ✅ CORREGIDO: distingue celda vacía de nota 0
    // 'NE' (No Entregó) se conserva tal cual (no como número) para poder
    // mostrarlo distinto de un 0 real — cuenta como 0 en la suma ponderada
    // de abajo vía _gnum(), igual que en index.html/Code.Notas.gs.
    const gmap = {};
    grdRows.filter(r => String(r[4])===studentId)
           .forEach(r => {
             const val = r[5];
             if (val !== '' && val !== null && val !== undefined) {
               gmap[r[2]+'__'+r[3]] = (String(val).trim().toUpperCase()==='NE') ? 'NE' : +val;
             }
           });

    const actItems = actNames.map(n => ({
      name: n,
      grade: gmap['actividad__'+n] !== undefined ? gmap['actividad__'+n] : null
    }));
    const actVals = actItems.map(a=>a.grade).filter(g=>g!==null);
    // Sin redondear — entra directo a la suma ponderada más abajo, igual
    // que grdCalcFinal en index.html. Redondear este intermedio a 1 decimal
    // antes de sumar es lo que hacía que la definitiva mostrada aquí no
    // coincidiera con la que calcula la app del docente.
    const actAvg  = actVals.length
      ? actVals.reduce((a,b)=>a+_gnum(b),0)/actVals.length : null;

    // ✅ FIX: estos dos "weight:5" quedaban fijos aunque weights.autoeval /
    // weights.coeval (ya corregidos arriba con _getWeights) trajeran otro
    // valor — sumW más abajo pesa por c.weight, así que la definitiva seguía
    // calculándose con 5%/5% aunque _calcPesos ya devolviera los reales.
    const componentes = [
      { key:'actividades', label:'Actividades de clase', weight:weights.actividades,
        grade:actAvg, actItems },
      { key:'autoeval', label:'Autoevaluación', weight:weights.autoeval,
        grade: gmap['autoeval___']!==undefined ? gmap['autoeval___'] : null },
      { key:'coeval',   label:'Coevaluación',   weight:weights.coeval,
        grade: gmap['coeval___']!==undefined   ? gmap['coeval___']   : null },
      { key:'final',    label:'Evaluación final', weight:weights.final,
        grade: gmap['final___']!==undefined    ? gmap['final___']    : null }
    ];
    spRows.forEach(sp => {
      componentes.push({ key:'especial_'+sp.id, label:sp.name, weight:sp.weight,
        grade: gmap['especial__'+sp.id]!==undefined ? gmap['especial__'+sp.id] : null });
    });

    const totalPct = componentes.reduce((s,c)=>s+c.weight, 0);
    let sumW = 0;
    // ✅ CORREGIDO: el 0 real sí cuenta para la definitiva
    componentes.forEach(c => { sumW += (c.grade !== null ? _gnum(c.grade) : 0) * (c.weight / 100); });
    let definitiva = totalPct>0 ? notaUnDecimalC_(sumW/(totalPct/100)) : null;

    // ✅ NUEVO: nivelación — mismo mecanismo genérico de saveGrade que usa el
    // resto de la app (component:'nivelacion', itemId:'_'), sin sheet nueva.
    // Si el docente diligenció una nota de nivelación para este periodo, la
    // definitiva que ve el estudiante/acudiente se fija en 3.0 y se marca el
    // periodo como nivelado — el valor real de la nivelación queda solo para
    // registro interno del docente, no se muestra aquí.
    const nivelacionGrade = gmap['nivelacion___'] !== undefined ? gmap['nivelacion___'] : null;
    const nivelado = nivelacionGrade !== null;
    if (nivelado) definitiva = 3.0;

    periodosData.push({
      period, componentes, definitiva, totalPct,
      actCount: actNames.length, isActive: period===activePeriod,
      nivelado
    });
  });

  const definitivasAno = periodosData
    .filter(p => p.definitiva !== null)
    .map(p => p.definitiva);
  const definitivaAnual = definitivasAno.length > 0
    ? notaUnDecimalC_(definitivasAno.reduce((a,b)=>a+b,0) / definitivasAno.length)
    : null;

  return { ok:true, nombre:_nombreAbreviado(nombre), course:curso, activePeriod, code, periodos:periodosData, definitivaAnual,
           asistencia:_asistenciaDelAnio(curso, nombre, studentId) };
}


// ════════════════════════════════════════════════════════════════
// HTML
// ════════════════════════════════════════════════════════════════
function buildHTML() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Consulta de Notas</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{
  font-family:'Inter',system-ui,sans-serif;
  background:#f0f4f8;
  color:#1a2332;
  min-height:100vh;
  padding-bottom:32px;
}
.header{
  background:#fff;
  border-bottom:3px solid #1a6b5a;
  padding:14px 20px;
  display:flex;align-items:center;gap:12px;
  margin-bottom:24px;
}
.header-icon{font-size:1.6rem}
.header-title{font-size:1rem;font-weight:700;color:#1a2332;letter-spacing:-.3px}
.header-sub{font-size:.7rem;color:#6b7a8d;margin-top:1px}
.card{
  background:#fff;
  border-radius:12px;
  box-shadow:0 2px 12px rgba(0,0,0,.08);
  padding:24px;
  max-width:560px;
  margin:0 auto 20px;
}
.card-title{
  font-size:1.15rem;font-weight:700;color:#1a6b5a;
  text-align:center;margin-bottom:20px;
  padding-bottom:12px;
  border-bottom:2px solid #1a6b5a;
  display:flex;align-items:center;justify-content:center;gap:8px;
}
.form-row{
  display:flex;align-items:center;gap:10px;
  margin-bottom:6px;flex-wrap:wrap;
}
.form-label{
  font-size:.85rem;font-weight:600;color:#1a2332;
  white-space:nowrap;min-width:140px;
}
.form-input{
  flex:1;min-width:140px;
  border:1.5px solid #c8d5e0;border-radius:8px;
  padding:10px 13px;font-size:.9rem;font-family:'Inter',sans-serif;
  outline:none;transition:border-color .2s;
  background:#f8fafc;color:#1a2332;
}
.form-input:focus{border-color:#1a6b5a;background:#fff}
.form-input::placeholder{color:#9baab8}
.hint-text{font-size:.72rem;color:#6b7a8d;margin-bottom:14px;padding-left:150px}
.search-btn{
  display:block;width:100%;
  background:#1a6b5a;color:#fff;border:none;border-radius:8px;
  padding:12px;font-family:'Inter',sans-serif;font-size:.9rem;font-weight:600;
  cursor:pointer;transition:background .2s;letter-spacing:.2px;
}
.search-btn:hover{background:#145548}
.search-btn:active{background:#0f3f35}
.err-msg{
  display:none;margin-top:12px;
  background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;
  padding:10px 13px;font-size:.82rem;color:#b91c1c;
}
.err-msg.show{display:flex;align-items:center;gap:7px}
.loading{
  text-align:center;padding:28px;color:#6b7a8d;font-size:.85rem;
}
.spinner{
  width:20px;height:20px;
  border:2.5px solid #d1e0d8;border-top-color:#1a6b5a;
  border-radius:50%;animation:spin .7s linear infinite;
  margin:0 auto 10px;
}
@keyframes spin{to{transform:rotate(360deg)}}
.result-wrap{max-width:900px;margin:0 auto;padding:0 12px}
.result-header{
  background:#fff;border-radius:12px;
  box-shadow:0 2px 12px rgba(0,0,0,.08);
  padding:16px 20px;margin-bottom:14px;
  border-left:4px solid #1a6b5a;
}
.found-label{
  font-size:.68rem;font-weight:600;letter-spacing:1.2px;
  text-transform:uppercase;color:#1a6b5a;margin-bottom:4px;
  display:flex;align-items:center;gap:5px;
}
.student-name{font-size:1.15rem;font-weight:700;color:#1a2332;letter-spacing:-.3px;}
.student-meta{font-size:.76rem;color:#6b7a8d;margin-top:3px;}
.course-block{
  background:#fff;border-radius:12px;
  box-shadow:0 2px 12px rgba(0,0,0,.08);
  overflow:hidden;margin-bottom:16px;
  padding:16px 16px 0;
}
.course-head{
  padding:12px 18px;border-bottom:2px solid #1a6b5a;
  display:flex;align-items:center;justify-content:space-between;
  flex-wrap:wrap;gap:8px;
}
.course-num{
  font-size:1rem;font-weight:700;color:#1a6b5a;
  display:flex;align-items:center;gap:7px;
}
.definitiva-badge{
  font-size:.82rem;font-weight:700;padding:5px 14px;
  border-radius:20px;border:2px solid;
}
.niv-badge{
  font-size:.68rem;font-weight:700;padding:3px 10px;
  border-radius:10px;background:#f3e8ff;color:#7c3aed;
  border:1px solid #d8b4fe;white-space:nowrap;
}
.table-wrap{overflow-x:auto;padding:0}
table{width:100%;border-collapse:collapse;min-width:400px;}
thead tr{background:#e8f5f1}
th{
  padding:10px 12px;
  font-size:.7rem;font-weight:700;letter-spacing:.3px;
  text-transform:uppercase;color:#1a6b5a;
  text-align:center;border-bottom:2px solid #b2dbd1;
  white-space:normal;line-height:1.3;vertical-align:bottom;
}
th.left{text-align:left}
td{padding:11px 12px;text-align:center;border-bottom:1px solid #edf2f7;font-size:.88rem;}
td.name-col{text-align:left;font-weight:500;font-size:.82rem;color:#4a5568;}
tbody tr:last-child td{border-bottom:none}
tbody tr:hover td{background:#f7faf9}
.nota{
  display:inline-block;
  font-family:'Inter',monospace;font-weight:700;
  font-size:.88rem;padding:3px 10px;
  border-radius:20px;min-width:44px;
}
.nota.hi{background:#dcfce7;color:#15803d}
.nota.ok{background:#dbeafe;color:#1e40af}
.nota.md{background:#fef9c3;color:#92400e}
.nota.fl{background:#fee2e2;color:#b91c1c}
.nota.nd{background:#f1f5f9;color:#94a3b8;font-weight:400;font-style:italic;font-size:.76rem}
.nota.ne{background:#fef2f2;color:#991b1b;font-size:.76rem}
.escala-leyenda{
  display:flex;gap:8px;flex-wrap:wrap;
  padding:8px 16px 12px;font-size:.68rem;
}
.esc-item{
  display:flex;align-items:center;gap:4px;
  padding:2px 8px;border-radius:10px;font-weight:600;
}
.pct-warn{
  margin:0 16px 14px;padding:9px 12px;
  background:#fffbeb;border:1px solid #fbbf24;border-radius:8px;
  font-size:.76rem;color:#92400e;
  display:flex;align-items:center;gap:6px;
}
.niv-notice{
  margin:0 16px 14px;padding:9px 12px;
  background:#f3e8ff;border:1px solid #d8b4fe;border-radius:8px;
  font-size:.76rem;color:#6b21a8;
  display:flex;align-items:center;gap:6px;
}
.page-footer{
  text-align:center;margin-top:24px;
  font-size:.68rem;color:#9baab8;
}
@media(max-width:480px){
  .form-row{flex-direction:column;align-items:stretch}
  .form-label{min-width:auto}
  .hint-text{padding-left:0}
  .card{padding:18px}
  th,td{padding:8px 8px;font-size:.75rem}
  .nota{font-size:.8rem;padding:2px 7px;min-width:36px}
}
</style>
</head>
<body>

<div class="header">
  <div class="header-icon">⚗️</div>
  <div>
    <div class="header-title">Laboratorio de Harvey · Química</div>
    <div class="header-sub">Colegio Rufino José Cuervo IED · Bogotá</div>
  </div>
</div>

<div class="card">
  <div class="card-title">🎓 Consulta tus Notas</div>
  <div class="form-row">
    <label class="form-label" for="codeInput">Ingresa tu Código:</label>
    <input class="form-input" id="codeInput" type="text"
      placeholder="Ej: 100401"
      maxlength="12"
      onkeydown="if(event.key==='Enter')buscar()">
  </div>
  <div class="hint-text">Tu código = curso + número de lista · Ejemplo: 1004<strong>01</strong></div>
  <button class="search-btn" onclick="buscar()">Buscar Notas</button>
  <div class="err-msg" id="errMsg">
    <span>⚠</span><span id="errTxt"></span>
  </div>
</div>

<div id="resultado"></div>

<div class="page-footer">
  Aquí aparecerán tus notas agrupadas por periodo.
</div>

<script>
// ✅ NUEVO: este portal es público y sin contraseña — cualquier visitante
// puede consultar cualquier código. Nombre de estudiante/acudiente y el
// código buscado se insertaban antes en innerHTML sin escapar (XSS
// almacenado/reflejado alcanzable sin autenticación). Todo texto que venga
// de datos (nombre, nombre de actividad, código buscado) debe pasar por acá.
function esc(s){
  if(s===null||s===undefined) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
// ✅ CORREGIDO: null/undefined = sin nota (gris), 0 real = rojo
// 'NE' = No Entregó — se distingue de un 0 real con su propia clase/leyenda.
function nc(n){
  if(n===null||n===undefined) return 'nd';
  if(n==='NE') return 'ne';
  if(n>=4.6) return 'hi';
  if(n>=4.0) return 'ok';
  if(n>=3.0) return 'md';
  return 'fl';
}
function nf(n){
  if(n===null||n===undefined) return '—';
  if(n==='NE') return 'NE';
  return n.toFixed(1);
}
function nivelLabel(n){
  if(n===null||n===undefined) return '';
  if(n>=4.6) return 'Superior';
  if(n>=4.0) return 'Alto';
  if(n>=3.0) return 'Básico';
  return 'Bajo';
}
function defColor(n){
  if(n===null) return '#6b7a8d';
  if(n>=4.6) return '#15803d';
  if(n>=4.0) return '#1e40af';
  if(n>=3.0) return '#92400e';
  return '#b91c1c';
}
function defBg(n){
  if(n===null) return '#f1f5f9';
  if(n>=4.6) return '#dcfce7';
  if(n>=4.0) return '#dbeafe';
  if(n>=3.0) return '#fef9c3';
  return '#fee2e2';
}

function buscar(){
  const code = document.getElementById('codeInput').value.trim();
  const errEl = document.getElementById('errMsg');
  const errTxt = document.getElementById('errTxt');
  errEl.classList.remove('show');

  if(!code){
    errTxt.textContent = 'Ingresa tu código';
    errEl.classList.add('show');
    return;
  }

  document.getElementById('resultado').innerHTML =
    '<div class="loading"><div class="spinner"></div>Buscando tus notas…</div>';

  google.script.run
    .withSuccessHandler(function(d){
      if(d.error){
        document.getElementById('resultado').innerHTML = '';
        const msgs = {
          notfound: 'Código no encontrado. Verifícalo; si estás seguro de que es correcto, intenta de nuevo en unos minutos o consulta con tu docente.',
          empty: 'Ingresa tu código.',
          config: 'Error de configuración. Contacta al docente.'
        };
        errTxt.textContent = msgs[d.error] || 'Error inesperado. Intenta de nuevo.';
        errEl.classList.add('show');
      } else {
        render(d);
      }
    })
    .withFailureHandler(function(err){
      document.getElementById('resultado').innerHTML = '';
      errTxt.textContent = 'Error: ' + err.message;
      errEl.classList.add('show');
    })
    .consultarEstudiante(code);
}

function render(d){
  const nombre=d.nombre, activePeriod=d.activePeriod, periodos=d.periodos,
        code=d.code, definitivaAnual=d.definitivaAnual;
  const curso=d.course||d.curso;
  if(!periodos||!periodos.length){
    document.getElementById('resultado').innerHTML=
      '<div style="text-align:center;padding:20px;color:#6b7a8d">Sin notas registradas aún.</div>';
    return;
  }

  const tabsHtml='<div style="display:flex;gap:6px;margin-bottom:14px;flex-wrap:wrap">'
    +periodos.map(p=>
      '<button onclick="showPer('+p.period+')" id="ptab_'+p.period+'"'
      +' style="padding:5px 16px;border-radius:6px;border:1.5px solid #1a2e5a;'
      +'font-size:.76rem;font-weight:700;cursor:pointer;font-family:inherit;transition:all .15s;'
      +(p.isActive?'background:#1a2e5a;color:white':'background:white;color:#1a2e5a')
      +'">P'+p.period+(p.isActive?' ★':'')+'</button>'
    ).join('')
    +'<button onclick="showPer(0)" id="ptab_0"'
    +' style="padding:5px 16px;border-radius:6px;border:1.5px solid #c9952a;'
    +'font-size:.76rem;font-weight:700;cursor:pointer;font-family:inherit;transition:all .15s;'
    +'background:white;color:#c9952a">🏆 Definitiva Anual</button>'
    +'</div>';

  const periodBlocks=periodos.map(p=>buildBlock({...p,nombre})).join('')
    +buildAnoBlock(definitivaAnual, periodos, nombre);

  document.getElementById('resultado').innerHTML=
    '<div class="result-wrap">'
    +'<div class="result-header">'
    +'<div class="found-label">✅ Resultados encontrados</div>'
    +'<div class="student-name">'+esc(nombre)+'</div>'
    +'<div class="student-meta">Código: <strong>'+esc(code)+'</strong> · Curso: <strong>'+esc(curso)+'</strong></div>'
    +asisHtml(d.asistencia)
    +'</div>'
    +'<div class="course-block">'
    +tabsHtml
    +periodBlocks
    +'</div></div>';

  showPer(activePeriod);
}

// Asistencia del año en números (sin porcentajes), como en los informes.
function asisHtml(a){
  if(!a||!a.clases) return '';
  const it=(n,l,c)=>'<div style="flex:1;min-width:86px;border:1px solid #e2e8f0;border-radius:8px;padding:6px;text-align:center">'
    +'<div style="font-size:1.1rem;font-weight:700;color:'+c+'">'+n+'</div>'
    +'<div style="font-size:.62rem;color:#6b7a8d;text-transform:uppercase;letter-spacing:.4px">'+l+'</div></div>';
  return '<div style="margin-top:10px;font-size:.68rem;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#1a6b5a">Asistencia del año</div>'
    +'<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">'
    +it(a.asistencias,'Asistencias','#166534')+it(a.inasistencias,'Inasistencias','#991b1b')
    +it(a.retardos,'Retardos','#c2410c')+it(a.evasiones,'Evasiones','#0e7490')+it(a.justificadas,'Justificadas','#6d28d9')
    +'</div>';
}

function showPer(period){
  document.querySelectorAll('[id^="pblk_"]').forEach(el=>el.style.display='none');
  document.querySelectorAll('[id^="ptab_"]').forEach(el=>{
    el.style.background='white';
    el.style.color=el.id==='ptab_0'?'#c9952a':'#1a2e5a';
  });
  const blk=document.getElementById('pblk_'+period);
  const tab=document.getElementById('ptab_'+period);
  if(blk)blk.style.display='block';
  if(tab){
    tab.style.background=period===0?'#c9952a':'#1a2e5a';
    tab.style.color='white';
  }
}

function buildAnoBlock(definitivaAnual, periodos, nombre){
  const def = definitivaAnual;
  const nivel = nivelLabel(def);
  let rows = periodos.map(p=>
    '<tr>'
    +'<td class="name-col">Periodo '+p.period+(p.nivelado?' <span style="font-size:.65rem;color:#7c3aed;font-weight:700">(nivelado)</span>':'')+'</td>'
    +'<td><span class="nota '+nc(p.definitiva)+'">'+nf(p.definitiva)+'</span></td>'
    +'</tr>'
  ).join('');
  rows += '<tr style="background:#fef3d0;font-weight:700;border-top:2px solid #c9952a">'
    +'<td class="name-col" style="color:#92400e;font-weight:700">🏆 Definitiva Anual</td>'
    +'<td><span class="nota" style="font-size:1rem;font-weight:800;color:'+defColor(def)+';background:'+defBg(def)+'">'+(def!==null?def.toFixed(1):'—')+'</span></td>'
    +'</tr>';

  return '<div id="pblk_0" style="display:none">'
    +'<div class="course-head" style="border-bottom-color:#c9952a">'
    +'<div class="course-num" style="color:#c9952a">🏆 Definitiva Anual</div>'
    +(def!==null?'<div class="definitiva-badge" style="color:'+defColor(def)+';border-color:'+defColor(def)+';background:'+defBg(def)+'">'
      +def.toFixed(1)+' · '+nivel+'</div>':'')
    +'</div>'
    +'<div class="table-wrap"><table>'
    +'<thead><tr>'
    +'<th class="left">Periodo</th>'
    +'<th>Definitiva</th>'
    +'</tr></thead>'
    +'<tbody>'+rows+'</tbody>'
    +'</table></div>'
    +'<div style="padding:10px 16px 14px;font-size:.72rem;color:#6b7a8d">'
    +'Promedio de las definitivas de los 3 periodos académicos.'
    +'</div>'
    +'</div>';
}

function buildBlock(p){
  const{period,componentes,definitiva,totalPct,nivelado}=p;
  const def=definitiva;
  const nivel=nivelLabel(def);

  let html='<div id="pblk_'+period+'" style="display:none">'
    +'<div class="course-head">'
    +'<div class="course-num"><span>Periodo '+period+'</span>'
    +(nivel?'<span style="font-size:.68rem;padding:2px 8px;border-radius:10px;font-weight:600;background:'+defBg(def)+';color:'+defColor(def)+'">'+nivel+'</span>':'')
    +(nivelado?'<span class="niv-badge">📘 Periodo nivelado</span>':'')
    +'</div>'
    +'<div class="definitiva-badge" style="color:'+defColor(def)+';border-color:'+defColor(def)+';background:'+defBg(def)+'">'
    +(def!==null?'Definitiva: '+def.toFixed(1):'Sin definitiva aún')
    +'</div></div>';

  if(nivelado){
    html+='<div class="niv-notice">📘 Este periodo se niveló: la definitiva mostrada corresponde a la nota mínima de aprobación (3.0), independiente del detalle por componente de abajo.</div>';
  }

  const actComp=componentes.find(c=>c.key==='actividades');
  const otherComps=componentes.filter(c=>c.key!=='actividades');

  let thd='<th class="left">Estudiante</th>';
  (actComp?.actItems||[]).forEach((a)=>{
    thd+='<th title="'+esc(a.name)+'">'
      +'<div style="font-size:.65rem;max-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(a.name)+'</div>'
      +'</th>';
  });
  otherComps.forEach(c=>{
    thd+='<th>'+esc(c.label)+'<br><span style="font-weight:400;font-size:.65rem">'+c.weight+'%</span></th>';
  });
  thd+='<th style="background:#1a3d6b;color:#f5d06a">DEFINITIVA</th>';

  let trow='<td class="name-col">'+esc(p.nombre)+'</td>';
  (actComp?.actItems||[]).forEach(a=>{
    trow+='<td><span class="nota '+nc(a.grade)+'"'+(a.grade==='NE'?' title="No entregado — cuenta como 0.0 en la definitiva"':'')+'>'+nf(a.grade)+'</span></td>';
  });
  otherComps.forEach(c=>{
    trow+='<td><span class="nota '+nc(c.grade)+'"'+(c.grade==='NE'?' title="No entregado — cuenta como 0.0 en la definitiva"':'')+'>'+nf(c.grade)+'</span></td>';
  });
  trow+='<td style="background:#fef3d0"><span class="nota" style="font-size:.95rem;font-weight:700;color:'+defColor(def)+'">'
    +(def!==null?def.toFixed(1):'—')+'</span></td>';

  html+='<div class="table-wrap"><table>'
    +'<thead><tr>'+thd+'</tr></thead>'
    +'<tbody><tr>'+trow+'</tr></tbody>'
    +'</table></div>';

  const tieneNE = (actComp?.actItems||[]).some(a=>a.grade==='NE') || otherComps.some(c=>c.grade==='NE');
  html+='<div class="escala-leyenda">'
    +'<span class="esc-item" style="background:#dcfce7;color:#15803d">Superior 4.6–5.0</span>'
    +'<span class="esc-item" style="background:#dbeafe;color:#1e40af">Alto 4.0–4.5</span>'
    +'<span class="esc-item" style="background:#fef9c3;color:#92400e">Básico 3.0–3.9</span>'
    +'<span class="esc-item" style="background:#fee2e2;color:#b91c1c">Bajo 0.0–2.9</span>'
    +(tieneNE?'<span class="esc-item" style="background:#fef2f2;color:#991b1b">NE No entregado (cuenta 0.0)</span>':'')
    +'</div>';

  if(totalPct<100 && !nivelado){
    html+='<div class="pct-warn">⚠ Periodo en curso — la nota puede cambiar a medida que se registren más actividades.</div>';
  }

  html+='</div>';
  return html;
}
<\/script>
</body>
</html>`;
}
