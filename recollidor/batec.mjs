// Recol·lector · BATEC (fase C, peça 3 del pla «Lichess sense penjades», 20 des. 2026): una execució curta (2–4 min) que
// llança el Worker unes quantes vegades al dia. Baixa (amb el token) les rondes acabades des de l'últim batec de les
// retransmissions oficials i de les de la comunitat jugades a Espanya, i n'afegeix les partides a les files dels
// jugadors (f<FIDE>:li) que ja tenen fila o són ESP. Així una ronda d'avui ja és a la base quan s'obre l'eina.
//  · No baixa cap arxiu mensual ni fa servir la memòria de GitHub: el seu estat és a la D1 (m:li:batec, rondes fetes).
//  · Només números FIDE (l'assignació pel nom la fa la nit, que també recull el mes en curs i, per tant, no esborra el
//    que hi ha afegit el batec: mes-en-curs.mjs).
//  · Al registre, només xifres.
import { pgnParser, espIds, fideDe, empaqueta, desempaqueta, nomesXifres } from "./comu.mjs";
import { partidaCompacta } from "./lichess-lib.mjs";
import { senyalEspanya } from "./comunitat-lib.mjs";
import { rondesNoves, podaFetes, afegeixAFila, DIES_BATEC } from "./batec-lib.mjs";
import { clientLichess } from "./lichess-client.mjs";
import { d1 } from "./d1.mjs";
import { escriuC2Batec } from "./c2.mjs";
import { FONT_COMUNITAT } from "./fonts-lib.mjs";
import { idPartida } from "./c2-lib.mjs";
import { desaRegistre, resumLichess, mesGrans } from "./registre.mjs";

export const TEMPS_BATEC = 10 * 60e3;   // com a molt (la resta, al batec següent)
export const MAX_RONDES = 150;          // rondes per batec
export const MAX_FITXES = 60;           // fitxes de tornejos (rondes de la comunitat i actius sense rondes)
export const DIES_CLUB = 21;            // v63: tornejos del club (taula «ac») apuntats els últims N dies

const dia = ms => new Date(ms).toISOString().slice(0, 10);

export async function batec({ db, li, ESP, log = console.log, ara = Date.now(), temps = TEMPS_BATEC, c2 = process.env.C2 !== "0" }) {
  const t0 = Date.now(), TS = Math.floor(ara / 1000);
  const st = { tornejos: 0, fitxes: 0, rondes: 0, rondesBaixades: 0, rondesFallades: 0, pendents: 0, partides: 0, ambJugador: 0, jugadors: 0, filesNoves: 0, files: 0, afegides: 0 };
  const r0 = await db.llegeix(["m:li:batec", "m:li:h"]);
  const estat = r0.has("m:li:batec") ? desempaqueta(r0.get("m:li:batec").d) : { fetes: {} };
  const ambFila = new Set(Object.keys(r0.has("m:li:h") ? desempaqueta(r0.get("m:li:h").d).h || {} : {}));
  const pob = f => ambFila.has(f) || ESP.has(f);

  // 1. Tornejos: oficials recents (amb les rondes), actius de lichess.org/broadcast i de la comunitat amb senyal d'Espanya
  const tours = new Map();
  const posa = (t, rounds) => { if (t && t.id) tours.set(t.id, { id: t.id, nom: t.name || (tours.get(t.id) || {}).nom || "", tier: t.tier || 0, esp: senyalEspanya(t), rounds: rounds || (tours.get(t.id) || {}).rounds || [] }); };
  const ix = await li.ndjson("https://lichess.org/api/broadcast?nb=100");
  if (Array.isArray(ix)) for (const x of ix) posa(x.tour, x.rounds);
  const sense = new Set();   // tornejos sense rondes a la llista: cal la fitxa
  const top = await li.json("https://lichess.org/api/broadcast/top?page=1");
  for (const x of (top && !top._429 && top.active) || []) if (x.tour && (x.tour.tier || senyalEspanya(x.tour)) && !tours.has(x.tour.id)) { posa(x.tour); sense.add(x.tour.id); }
  try {   // la comunitat jugada a Espanya, del catàleg de la D1 (taula «bc»), que ha acabat fa poc o encara es juga
    const r = await db.query("SELECT id FROM bc WHERE tier = 0 AND esp = 1 AND dl >= ? AND d <= ?", [dia(ara - DIES_BATEC * 864e5), dia(ara)]);
    for (const { id } of r.results || []) if (!tours.has(id)) { tours.set(id, { id, tier: 0, esp: true, rounds: [] }); sense.add(id); }
  } catch (e) { log("batec: no s'ha pogut llegir el catàleg (" + String(e.message || e).slice(0, 120) + ")"); }
  try {   // v63: retransmissions dels tornejos que han carregat els entrenadors (taula «ac»), encara que no tinguin senyal d'Espanya
    const r = await db.query("SELECT li FROM ac WHERE ts > ?", [Math.floor(ara / 1000) - DIES_CLUB * 86400]);
    for (const x of r.results || []) for (const id of JSON.parse(x.li || "[]")) {
      if (!/^[A-Za-z0-9]{8}$/.test(id)) continue;
      st.delClub = (st.delClub || 0) + 1;
      if (tours.has(id)) tours.get(id).esp = true; else { tours.set(id, { id, tier: 0, esp: true, rounds: [] }); sense.add(id); }
    }
  } catch (e) { if (!/no such table/i.test(String(e.message || e))) log("batec: no s'han pogut llegir els tornejos del club (" + String(e.message || e).slice(0, 120) + ")"); }
  for (const id of sense) {
    if (st.fitxes >= MAX_FITXES || Date.now() - t0 > temps / 3) break;
    const j = await li.json(`https://lichess.org/api/broadcast/${id}`);
    st.fitxes++;
    if (j && !j._429 && j.tour) { const v = tours.get(id); posa(j.tour, j.rounds); if (v && v.esp) tours.get(id).esp = true; }
  }
  st.tornejos = tours.size;

  // 2. Rondes noves → partides dels jugadors de la població
  const fetes = podaFetes(estat.fetes, ara);
  const noves = rondesNoves([...tours.values()], fetes, ara);
  st.rondes = noves.length;
  const deComunitat = new Set();   // etiqueta de font: les partides de les retransmissions no oficials
  const deTorneig = new Map();     // partida → torneig (registre de lectures)
  const perJugador = new Map(), totes = [];   // totes: per a la C2 (pt/jp/jv), també les dels jugadors de fora del cens
  for (const { ronda, tour } of noves) {
    const oficial = !!(tours.get(tour) || {}).tier;
    if (st.rondesBaixades + st.rondesFallades >= MAX_RONDES || Date.now() - t0 > temps) { st.pendents++; continue; }
    const pgn = await li.text(`https://lichess.org/api/broadcast/round/${ronda}.pgn`);
    if (pgn == null || pgn._429) { st.rondesFallades++; continue; }   // es tornarà a provar al batec següent
    st.rondesBaixades++;
    const p = pgnParser(({ h, mv }) => {
      st.partides++;
      const qui = [fideDe(h.WhiteFideId), fideDe(h.BlackFideId)].filter(f => f && pob(f));
      const g = partidaCompacta(h, mv);
      if (!g) return;
      totes.push(g); deTorneig.set(g, tour); if (!oficial) deComunitat.add(g);
      if (!qui.length) return;
      st.ambJugador++;
      for (const f of new Set(qui)) { let l = perJugador.get(f); if (!l) perJugador.set(f, l = []); l.push(g); }
    });
    for (const l of String(pgn).split("\n")) p.linia(l);
    p.acaba();
    fetes[ronda] = ara;
  }
  st.jugadors = perJugador.size;

  // 3. Files: llegir, afegir les noves (sense repetides) i escriure les que han canviat
  const claus = [...perJugador.keys()].map(f => `f${f}:li`);
  const actuals = claus.length ? await db.llegeix(claus) : new Map();
  const escriure = [];
  for (const [f, nous] of perJugador) {
    const k = `f${f}:li`, x = actuals.get(k);
    if (!x) st.filesNoves++;
    const r = afegeixAFila(x ? desempaqueta(x.d) : null, nous, TS);
    if (r.afegides) { escriure.push({ k, v: TS, d: r.d }); st.afegides += r.afegides; }
  }
  if (escriure.length) await db.escriu(escriure);
  st.files = escriure.length;
  let idsNoves = new Set();
  // Fase C2: totes les partides de les rondes noves a pt/jp/jv (sense tocar les que ja hi són)
  if (c2 !== false) {
    try { const r = await escriuC2Batec({ db, partides: totes, ts: TS, fontDe: g => (deComunitat.has(g) ? FONT_COMUNITAT : "") }); st.c2 = r.senseTaules ? -1 : r.partides; st.c2Jugadors = r.jugadors || 0; if (!r.senseTaules) st.c2Noves = r.noves; idsNoves = r.idsNoves || idsNoves; }
    catch (e) { st.c2Error = 1; log("batec: C2 " + String(e.message || e).slice(0, 160)); }
  }
  st.segons = Math.round((Date.now() - t0) / 1000);
  await db.escriu([{ k: "m:li:batec", v: TS, d: empaqueta({ ts: TS, fetes, st, lichess: nomesXifres(li.salut()) }) }]);
  const perTorneig = new Map(), comptades = new Set();
  for (const [g, t] of deTorneig) { const id = idPartida(g); if (!idsNoves.has(id) || comptades.has(id)) continue; comptades.add(id); const n = (tours.get(t) || {}).nom || ""; perTorneig.set(n, (perTorneig.get(n) || 0) + 1); }
  const lx = resumLichess(li.salut());
  await desaRegistre({ db, ts: TS, log, fila: { t: "batec", s: st.segons, ro: st.rondesBaixades, fa: st.rondesFallades, pe: st.pendents, pa: st.partides, no: st.c2Noves || 0, ju: st.c2Jugadors || 0,
    li: lx, to: mesGrans(perTorneig), nt: perTorneig.size, ...(st.c2Error ? { err: "No s'han pogut desar les partides noves." } : {}) } });
  return st;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t0 = Date.now();
  const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s]`, ...a);
  const li = clientLichess({ token: process.env.LICHESS_TOKEN, log, pressupost: { cerca: { crides: 0 } } });
  const tk = await li.comprovaToken();
  log("Lichess: " + (tk.token ? "amb token" : "SENSE token"));
  const st = await batec({ db: d1(), li, ESP: espIds(), log });
  console.log("RESUM " + JSON.stringify(nomesXifres({ ...st, lichess: li.salut() }) || {}));
}
