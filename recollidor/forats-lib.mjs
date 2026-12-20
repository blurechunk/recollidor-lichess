// Recol·lector · forats dels arxius mensuals oficials de Lichess: funcions sense xarxa (per a forats.mjs i les proves).
// 16 des. 2026 (prova del forat): l'arxiu oficial de juliol del 2026
// (lichess_db_broadcast_2026-07.pgn.zst, publicat el 16 d'agost) no té gairebé res del 25 al 31 de juliol
// (29 partides, quan els altres dies en té ~1.000). La resta de mesos arriben bé fins a final de mes.
// Aquells dies es recuperen de l'API de Lichess (calendari → tornejos oficials → PGN de cada torneig).

// Dies que falten a l'arxiu del mes. Si Lichess mai torna a publicar el mes sencer, es pot treure d'aquí
// (les partides repetides es descarten igualment, clauDup).
export const FORATS = [
  { mes: "2026-07", de: "2026-07-25", a: "2026-07-31" },
];

// Identificadors de ronda dels enllaços d'una pàgina del calendari (/broadcast/calendar/AAAA/M):
// «/broadcast/<torneig>/<ronda>/<id de 8>»
export function rondesDelCalendari(html) {
  const ids = new Set();
  for (const m of String(html).matchAll(/href="\/broadcast\/[^"/]+\/[^"/]+\/([A-Za-z0-9]{8})"/g)) ids.add(m[1]);
  return [...ids];
}

const dia = ms => ms ? new Date(ms).toISOString().slice(0, 10) : "";
// Un torneig oficial (amb tier) que es juga, almenys un dia, dins del forat
export function tourAlForat(t, forat) {
  if (!t || !t.tier) return false;
  const d = (t.dates || []).filter(Boolean);
  if (!d.length) return false;
  const ini = dia(d[0]), fi = dia(d[d.length - 1]);
  return ini <= forat.a && fi >= forat.de;
}

// Data d'una partida (AAAA-MM-DD) segons Date o UTCDate; "" si no en porta una de completa
export function dataPgn(h) {
  for (const k of ["Date", "UTCDate"]) {
    const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(h[k] || "");
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return "";
}

// D'un PGN de torneig, només les partides dels dies del forat (la resta ja són a l'arxiu del mes)
export function partidesDelForat(pgn, forat) {
  const parts = String(pgn).replace(/\r/g, "").split(/\n(?=\[Event )/);
  const bones = [];
  for (const g of parts) {
    if (!/^\[Event /.test(g.trimStart())) continue;
    const h = {};
    for (const m of g.matchAll(/^\[(\w+) "(.*)"\]$/gm)) h[m[1]] = m[2];
    const d = dataPgn(h);
    if (d && d >= forat.de && d <= forat.a) bones.push(g.trim());
  }
  return bones.length ? bones.join("\n\n") + "\n\n" : "";
}
