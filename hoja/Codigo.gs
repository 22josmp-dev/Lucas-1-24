/**
 * Backend gratuito para "Diciembre con Lucas" (Neuma).
 * Pega este código en Extensiones → Apps Script de tu hoja de cálculo
 * y publícalo como Aplicación web (Ejecutar como: Yo · Acceso: Cualquier persona).
 * Las hojas "notas" y "lecturas" se crean solas la primera vez.
 * Para borrar una nota de cualquier persona, elimina su fila en la hoja "notas".
 */
const NOTAS = 'notas', LECTURAS = 'lecturas';
const NH = ['id', 'dia', 'tipo', 'texto', 'nombre', 'fecha', 'editada', 'autor'];
const RH = ['dia', 'autor', 'nombre', 'fecha'];
const TIPOS = ['obs', 'idea', 'preg', 'pens'];

function hoja_(nombre, encabezados) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nombre);
  if (!sh) { sh = ss.insertSheet(nombre); sh.appendRow(encabezados); sh.setFrozenRows(1); }
  return sh;
}
function autorDe_(secreto) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(secreto), Utilities.Charset.UTF_8);
  return bytes.slice(0, 12).map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('');
}
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function ms_(v) { return v instanceof Date ? v.getTime() : (Number(v) || 0); }
function texto_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; } // evita que el texto se lea como fórmula

function leerTodo_() {
  const notas = hoja_(NOTAS, NH).getDataRange().getValues().slice(1)
    .filter(function (r) { return r[0] !== '' && r[3] !== ''; })
    .map(function (r) {
      return { id: String(r[0]), day: Number(r[1]), kind: String(r[2]), text: String(r[3]), name: String(r[4]),
               at: ms_(r[5]), edited: r[6] !== '', uid: String(r[7]) };
    });
  const lecturas = hoja_(LECTURAS, RH).getDataRange().getValues().slice(1)
    .filter(function (r) { return r[0] !== ''; })
    .map(function (r) { return { day: Number(r[0]), uid: String(r[1]) }; });
  return { ok: true, notes: notas, reads: lecturas };
}

function doGet() { return json_(leerTodo_()); }

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad' }); }
  const secreto = String(b.secret || '');
  if (secreto.length < 16) return json_({ ok: false, error: 'auth' });
  const autor = autorDe_(secreto);
  const dia = Number(b.day);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (b.action === 'add') {
      const t = String(b.text || '').trim().slice(0, 2000);
      if (!t || !(dia >= 1 && dia <= 24)) return json_({ ok: false, error: 'bad' });
      const tipo = TIPOS.indexOf(b.kind) >= 0 ? b.kind : 'obs';
      const nombre = String(b.name || '').trim().slice(0, 40) || 'Anónimo';
      hoja_(NOTAS, NH).appendRow([Utilities.getUuid().slice(0, 13), dia, tipo, texto_(t), texto_(nombre), new Date(), '', autor]);
    } else if (b.action === 'edit' || b.action === 'del') {
      const sh = hoja_(NOTAS, NH), vals = sh.getDataRange().getValues();
      for (let i = 1; i < vals.length; i++) {
        if (String(vals[i][0]) !== String(b.id)) continue;
        if (String(vals[i][7]) !== autor) return json_({ ok: false, error: 'auth' });
        if (b.action === 'del') sh.deleteRow(i + 1);
        else {
          const t = String(b.text || '').trim().slice(0, 2000);
          if (!t) return json_({ ok: false, error: 'bad' });
          sh.getRange(i + 1, 4).setValue(texto_(t));
          sh.getRange(i + 1, 7).setValue(new Date());
        }
        break;
      }
    } else if (b.action === 'read') {
      if (!(dia >= 1 && dia <= 24)) return json_({ ok: false, error: 'bad' });
      const sh = hoja_(LECTURAS, RH), vals = sh.getDataRange().getValues();
      let fila = -1;
      for (let i = 1; i < vals.length; i++) if (Number(vals[i][0]) === dia && String(vals[i][1]) === autor) { fila = i + 1; break; }
      if (b.on && fila < 0) sh.appendRow([dia, autor, texto_(String(b.name || '').trim().slice(0, 40)), new Date()]);
      if (!b.on && fila > 0) sh.deleteRow(fila);
    } else {
      return json_({ ok: false, error: 'bad' });
    }
    return json_(leerTodo_());
  } finally {
    lock.releaseLock();
  }
}
