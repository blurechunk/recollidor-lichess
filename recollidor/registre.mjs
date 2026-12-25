// Recol·lector · REGISTRE DE LECTURES (v80, 25 des. 2026): cada execució (batec o nit) deixa una fila petita a la D1, «m:li:r:<hora>», amb
// què ha llegit i què ha afegit a la base. És el que ensenya el quadre de control de l'eina.
//  · En JSON pla (no comprimit): el servidor del club les passa tal com són.
//  · Una fila per execució: dues execucions alhora no es trepitgen.
//  · Si falla en desar-la, la lectura val igual: això no pot fer caure mai res.
export const REG_DIES = 400;          // el que es guarda
export const REG_TORNEJOS = 12;       // tornejos que es diuen a cada fila (els que més partides noves hi porten)
const clau = ts => "m:li:r:" + String(Math.floor(ts)).padStart(10, "0");

// Resum de la salut de Lichess: crides, errors i vegades que ens ha fet esperar
export function resumLichess(salut) {
  const l = Object.values((salut && salut.perTipus) || {}), s = k => l.reduce((n, x) => n + (+x[k] || 0), 0);
  return { cr: s("crides"), er: s("errors") + s("xarxa"), lim: s("n429"), tk: salut && salut.token ? 1 : 0 };
}
// Els tornejos amb més partides noves: Map nom → n, a [[nom, n]…]
export function mesGrans(m, max = REG_TORNEJOS) {
  return [...m].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, max).map(([n, x]) => [String(n || "Sense nom").replace(/\s+/g, " ").trim().slice(0, 90), x]);
}
// Total de la base després d'aquesta lectura: la nit el sap; el batec, l'últim que consta més les seves noves
export async function darrerTotal(db) {
  const r = await db.query("SELECT d FROM idx WHERE k >= 'm:li:r:' AND k < 'm:li:r;' ORDER BY k DESC LIMIT 12");
  for (const x of r.results || []) { try { const t = JSON.parse(x.d).tot; if (Number.isFinite(t) && t > 0) return t; } catch (e) { /* fila dolenta: la d'abans */ } }
  return null;
}
export async function desaRegistre({ db, ts, fila, env = process.env, log = () => {} }) {
  try {
    const f = { ts, run: +env.GITHUB_RUN_ID || 0, ...fila };
    if (f.tot === undefined) { const t = await darrerTotal(db); f.tot = t == null ? null : t + (f.no || 0) - (f.es || 0); }
    await db.escriu([{ k: clau(ts), v: Math.floor(ts), d: JSON.stringify(f) }]);
    if (f.t === "nit") await db.query("DELETE FROM idx WHERE k >= 'm:li:r:' AND k < ?", [clau(ts - REG_DIES * 86400)]);
    return f;
  } catch (e) { log("registre de lectures: no s'ha pogut desar (" + String(e.message || e).slice(0, 160) + ")"); return null; }
}
