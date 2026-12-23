// Fase C2 (21 des. 2026, peça 6 del pla «Lichess sense penjades»): cada partida un sol cop a la D1.
// Taules (a la mateixa base D1 que l'índex; només les escriu el recol·lector, el Worker només les llegeix):
//   pt (id, s, w, b, d, v, g)   una fila per partida. id = empremta de clauDup (mateixos jugadors, data i 24 primeres
//                               jugades = mateixa partida); s = signatura del contingut (si canvia, s'actualitza);
//                               w/b = números FIDE (del PGN o posats pel nom); d = data (per ordenar); g = partida compacta
//                               (JSON, el mateix format que les files f<FIDE>:li).
//                               f = fonts on surt i a = quan va entrar (22 des.; vegeu fonts-lib.mjs)
//   jp (j, p)                   jugador (número FIDE) → partida. Ara només números FIDE; més endavant, claus de nom.
//   jv (j, v, n)                versió i nombre de partides de cada jugador: el Worker munta «f<FIDE>:li» amb aquesta
//                               versió (l'eina no torna a baixar el que ja té).
// Aquí només hi ha funcions pures (proves sense D1): l'escriptura és a c2.mjs.
import crypto from "node:crypto";
import { clauDup } from "./lichess-lib.mjs";

export const TAULES_C2 = [
  "CREATE TABLE IF NOT EXISTS pt (id TEXT PRIMARY KEY, s TEXT NOT NULL, w TEXT, b TEXT, d TEXT, v INTEGER NOT NULL, g TEXT NOT NULL, f TEXT, a INTEGER) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS jp (j TEXT NOT NULL, p TEXT NOT NULL, PRIMARY KEY (j, p)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS jv (j TEXT PRIMARY KEY, v INTEGER NOT NULL, n INTEGER NOT NULL) WITHOUT ROWID",
];
// La versió de jv és el moment de l'execució + 1 s: la nit escriu també les files velles (f<FIDE>:li) amb v = TS i,
// si les dues versions fossin iguals, l'eina es pensaria que ja té la nova
export const C2_V_DESPL = 1;
export const C2_MAX_SQL = 92000;      // bytes per crida a la D1 (el límit d'una sentència és 100 kB)
export const C2_MAX_PT = 80000;       // bytes de la sentència de les partides dins una crida
export const ID_RE = /^[A-Za-z0-9_-]{16}$/;

const sha = x => crypto.createHash("sha1").update(x).digest("base64url");
export function idPartida(g) { return sha(clauDup(g)).slice(0, 16); }
export function signatura(g) { return sha(JSON.stringify(g)).slice(0, 12); }
export const jugadorsDe = g => [...new Set([g[2], g[3]].filter(f => /^\d{1,10}$/.test(String(f || ""))).map(String))];

// Literal SQL (les dades són nostres, però es fa bé igualment: cometes doblades i sense el caràcter nul)
export function lit(x) {
  if (x == null) return "NULL";
  if (typeof x === "number") { if (!Number.isFinite(x)) throw new Error("número no vàlid"); return String(Math.trunc(x)); }
  return "'" + String(x).replace(/\u0000/g, "").replace(/'/g, "''") + "'";
}
const tupla = xs => "(" + xs.map(lit).join(",") + ")";

// Estat que hi ha a la D1 d'una partida, comprimit en un text: «s|w|b»
export const estatDe = (s, w, b) => `${s}|${w || ""}|${b || ""}`;

// Compara una partida llegida aquesta execució amb el que hi ha a la D1 (estat «s|w|b» o undefined):
//   null si és igual; si no, {nova, treu: [jugadors que ja no hi són], posa: [jugadors nous]}
export function canviC2(g, s, estatD1) {
  const ara = jugadorsDe(g);
  if (estatD1 === undefined) return { nova: true, treu: [], posa: ara };
  const [s0, w0, b0] = estatD1.split("|");
  if (s0 === s) return null;
  const abans = [w0, b0].filter(Boolean);
  return { nova: false, treu: abans.filter(j => !ara.includes(j)), posa: ara.filter(j => !abans.includes(j)) };
}

// Sentències d'una crida: les partides (upsert), els jugadors nous de cada partida (INSERT OR IGNORE) i els que ja no hi
// són (nomesNoves: el batec no toca les partides que ja hi són, que la nit pot haver completat pel nom). «entrades» = [{id, s, g, treu, posa}]; torna [{sql, n}] (n = partides de la crida), sense passar mai de maxSql.
export function crides(entrades, ts, { maxSql = C2_MAX_SQL, maxPt = C2_MAX_PT, nomesNoves = false } = {}) {
  const out = [];
  let pt = [], ptMida = 0, jpPosa = [], jpTreu = [], mida = 0;
  const tanca = () => {
    if (!pt.length && !jpTreu.length) return;
    const sql = [];
    if (pt.length) sql.push((nomesNoves ? "INSERT OR IGNORE" : "INSERT") + " INTO pt (id, s, w, b, d, v, g, f, a) VALUES " + pt.join(",")
      + (nomesNoves ? "" : " ON CONFLICT(id) DO UPDATE SET s = excluded.s, w = excluded.w, b = excluded.b, d = excluded.d, v = excluded.v, g = excluded.g"));
    if (jpPosa.length) sql.push("INSERT OR IGNORE INTO jp (j, p) VALUES " + jpPosa.join(","));
    if (jpTreu.length) sql.push("DELETE FROM jp WHERE (j, p) IN (VALUES " + jpTreu.join(",") + ")");
    out.push({ sql: sql.join(";\n"), n: pt.length });
    pt = []; ptMida = 0; jpPosa = []; jpTreu = []; mida = 0;
  };
  for (const e of entrades) {
    if (!ID_RE.test(e.id)) throw new Error("id de partida estrany: " + e.id);
    const fila = tupla([e.id, e.s, e.g[2] || null, e.g[3] || null, String(e.g[7] || ""), ts, JSON.stringify(e.g), e.f || null, ts]);
    const posa = (e.posa || []).map(j => tupla([j, e.id])), treu = (e.treu || []).map(j => tupla([j, e.id]));
    const extra = fila.length + posa.reduce((s, x) => s + x.length + 1, 0) + treu.reduce((s, x) => s + x.length + 1, 0) + 400;
    if (fila.length + 400 > maxPt) throw new Error("partida massa llarga per a una crida: " + e.id);
    if (pt.length && (ptMida + fila.length > maxPt || mida + extra > maxSql)) tanca();
    pt.push(fila); ptMida += fila.length + 1; jpPosa.push(...posa); jpTreu.push(...treu); mida += extra;
  }
  tanca();
  return out;
}

// Canviar les etiquetes de font: [{id, f}] → crides (agrupades per etiqueta: gairebé totes són la mateixa)
export function cridesFonts(canvis, { maxSql = C2_MAX_SQL } = {}) {
  const per = new Map(), out = [];
  for (const { id, f } of canvis) { if (!ID_RE.test(id)) throw new Error("id de partida estrany: " + id); let l = per.get(f); if (!l) per.set(f, l = []); l.push(id); }
  let sql = [], mida = 0, n = 0;
  const tanca = () => { if (sql.length) out.push({ sql: sql.join(";\n"), n }); sql = []; mida = 0; n = 0; };
  for (const [f, ids] of per) for (let i = 0; i < ids.length; i += 300) {
    const tros = ids.slice(i, i + 300), s = `UPDATE pt SET f = ${lit(f)} WHERE id IN (${tros.map(lit).join(",")})`;
    if (sql.length && mida + s.length + 2 > maxSql) tanca();
    sql.push(s); mida += s.length + 2; n += tros.length;
  }
  tanca();
  return out;
}

// Esborrar partides que ja no surten a cap font: [{id, w, b}] → crides
export function cridesEsborra(llista, { maxSql = C2_MAX_SQL } = {}) {
  const out = [];
  for (let i = 0; i < llista.length; i += 300) {
    const tros = llista.slice(i, i + 300);
    const jp = tros.flatMap(x => [x.w, x.b].filter(Boolean).map(j => tupla([j, x.id])));
    const sql = ["DELETE FROM pt WHERE id IN (" + tros.map(x => lit(x.id)).join(",") + ")"];
    if (jp.length) sql.push("DELETE FROM jp WHERE (j, p) IN (VALUES " + jp.join(",") + ")");
    const s = sql.join(";\n");
    if (s.length > maxSql) throw new Error("crida d'esborrar massa llarga");
    out.push({ sql: s, n: tros.length });
  }
  return out;
}

// Versió i nombre de partides dels jugadors tocats (primer n = 0 per als que es queden sense cap partida)
export function cridesVersions(jugadors, v, { per = 400 } = {}) {
  const out = [], llista = [...jugadors];
  for (let i = 0; i < llista.length; i += per) {
    const l = llista.slice(i, i + per).map(lit).join(",");
    out.push({ sql: `UPDATE jv SET v = ${lit(v)}, n = 0 WHERE j IN (${l});\n`
      + `INSERT INTO jv (j, v, n) SELECT j, ${lit(v)}, count(*) FROM jp WHERE j IN (${l}) GROUP BY j ON CONFLICT(j) DO UPDATE SET v = excluded.v, n = excluded.n`, n: Math.min(per, llista.length - i) });
  }
  return out;
}

// Quantes partides es poden esborrar en una execució sense sospitar que una font ha fallat
export function esborratsPermesos(total) { return Math.max(200, Math.floor(total * 0.02)); }

// v63: cobertura de les plantilles del club. plantilles = [{t, nom, pl:[[fide, nom, club, cat, rival, elo]]}];
// amb = Set de números FIDE amb partides a la base (jv.n > 0). Torna totals, % i detall per torneig.
export function cobertura(plantilles, amb) {
  const detall = plantilles.map(x => {
    const te = y => y[0] && amb.has(String(y[0])), rv = x.pl.filter(y => y[4]);
    return { t: x.t, nom: x.nom, jugadors: x.pl.length, ambFide: x.pl.filter(y => y[0]).length, ambPartides: x.pl.filter(te).length, rivals: rv.length, rivalsAmbPartides: rv.filter(te).length };
  });
  const tot = { jugadors: 0, ambFide: 0, ambPartides: 0, rivals: 0, rivalsAmbPartides: 0 };
  for (const x of detall) for (const k in tot) tot[k] += x[k];
  return { tornejos: detall.length, ...tot, pct: tot.jugadors ? Math.round(1000 * tot.ambPartides / tot.jugadors) / 10 : 0, detall };
}
