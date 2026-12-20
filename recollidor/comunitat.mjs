// Recol·lector · CATÀLEG de retransmissions de Lichess i retransmissions de la COMUNITAT jugades a Espanya → arxius PGN
// al disc (un per torneig). Les llegeix després lichess.mjs igual que els arxius mensuals oficials.
// Catàleg a <DIR>/cataleg.json (es conserva entre execucions amb la memòria de GitHub; si es perd, es refà):
//  1. llavors (tornejos de la comunitat que l'eina ja ha trobat);
//  2. oficials (18 des., peça 2 del pla «Lichess sense penjades»): /api/broadcast (actius i darrers, amb les rondes) i
//     /api/broadcast/top (pàgines 1–20, el mateix que lichess.org/broadcast). No gasten el comptador per IP de la cerca;
//  3. cerca de text, només per descobrir creadors nous: és l'única crida que gasta el comptador per IP (30 unitats cada
//     3 minuts). Un nombre fix de pàgines per execució (pàgines 1–3 de cada paraula, que costen 1) i un CURSOR desat al
//     catàleg: l'execució següent continua on s'havia quedat (abans tornava a començar sempre per la pàgina 1 i el 16 des.
//     es va tallar a la primera pàgina);
//  4. bola de neu de creadors amb tornejos a Espanya (/api/broadcast/by/<creador>, amb el token);
//  5. PGN dels tornejos de la comunitat candidats.
// Totes les crides passen pel client únic (lichess-client.mjs).
import fs from "node:fs";
import { resumTour, fusionaTour, creadorsEspanyols, candidats, calBaixar } from "./comunitat-lib.mjs";
import { clientLichess } from "./lichess-client.mjs";

export const CERQUES = ["ajedrez", "escacs", "xadrez", "abierto", "obert", "campeonato", "campionat", "torneo", "torneig", "memorial",
  "por equipos", "per equips", "edades", "edats", "liga", "lliga", "rapidas", "actius"];
export const PAGINES_PER_PARAULA = 3;    // pàgines 1–3: cost 1 cadascuna al comptador per IP
export const CERCA_PER_EXECUCIO = 24;    // pàgines de cerca per execució (~2,6 min a 6,5 s): una volta sencera cada 2–3 nits
export const PAGINES_TOP = 20;           // màxim de l'API

const nomGrup = g => typeof g === "string" ? g : (g && g.name) || "";

// log: registre públic (només xifres); detall: noms de tornejos i creadors (van a l'informe detallat de la D1)
export async function recullComunitat({ DIR, llavors = [], log = console.log, detall = log, li = null, maxPaginesCreador = 60,
  paginesCerca = CERCA_PER_EXECUCIO, paginesTop = PAGINES_TOP, pausa = 800, espera429 = 65000 }) {
  li = li || clientLichess({ escala: pausa ? 1 : 0, espera429, log });
  fs.mkdirSync(`${DIR}/t`, { recursive: true });
  const fitxer = `${DIR}/cataleg.json`;
  let cat = { tours: {}, creadors: {}, baixats: {} };
  try { cat = Object.assign(cat, JSON.parse(fs.readFileSync(fitxer, "utf8"))); } catch {}
  const tours = new Map(Object.entries(cat.tours));
  const LLAVORS = new Set(llavors);
  for (const id of LLAVORS) { const t = tours.get(id); if (t && !t.esp) t.esp = true; }   // catàlegs desats abans del 15 des.
  const exec = (cat.execucio || 0) + 1;
  const abans = tours.size;
  const st = { nousTornejos: 0, baixats: 0, mbBaixats: 0, oficials: 0, top: 0 };
  const desa = () => { cat.tours = Object.fromEntries(tours); fs.writeFileSync(fitxer, JSON.stringify(cat)); };
  const afegeix = (t, extra) => {
    if (!t || !t.id) return;
    if (!tours.has(t.id)) st.nousTornejos++;
    tours.set(t.id, fusionaTour(tours.get(t.id), resumTour(t, LLAVORS.has(t.id), extra)));
  };

  // 1. Llavors
  for (const id of llavors) if (!tours.has(id)) { const j = await li.json(`https://lichess.org/api/broadcast/${id}`); if (j && j.tour) afegeix(j.tour, { grup: nomGrup(j.group), rondes: j.rounds }); }
  // 2. Oficials: actius i darrers (amb les rondes) i les pàgines de lichess.org/broadcast
  const ix = await li.ndjson("https://lichess.org/api/broadcast?nb=100");
  if (Array.isArray(ix)) for (const x of ix) if (x.tour) { afegeix(x.tour, { grup: nomGrup(x.group), rondes: x.rounds }); st.oficials++; }
  for (let p = 1; p && p <= paginesTop; ) {
    const j = await li.json(`https://lichess.org/api/broadcast/top?page=${p}`);
    if (!j || j._429) break;
    const l = [...(p === 1 ? j.active || [] : []), ...((j.past && j.past.currentPageResults) || [])];
    for (const x of l) if (x.tour) { afegeix(x.tour, { grup: nomGrup(x.group) }); st.top++; }
    p = j.past && j.past.nextPage;
  }
  log(`catàleg: oficials ${st.oficials} (actius i darrers) + ${st.top} de lichess.org/broadcast → ${tours.size} tornejos`);
  // 3. Cerca de text amb pressupost i cursor
  const cur = Object.assign({ i: 0, p: 1, voltes: 0 }, cat.cerca || {});
  const cerca = { pagines: 0, desDe: `${CERQUES[cur.i % CERQUES.length]}:${cur.p}` };
  while (cerca.pagines < paginesCerca) {
    const q = CERQUES[cur.i % CERQUES.length];
    const j = await li.json(`https://lichess.org/api/broadcast/search?q=${encodeURIComponent(q)}&page=${cur.p}`, { max429: 1 });
    if (j && j._429) { cerca.tallada = `${q}:${cur.p}`; break; }   // es continuarà des d'aquí la vegada següent
    cerca.pagines++;
    const l = (j && j.currentPageResults) || [];
    for (const x of l) afegeix(x.tour || x, { grup: nomGrup(x.group) });
    if (j && l.length && j.nextPage && cur.p < PAGINES_PER_PARAULA) cur.p++;
    else { cur.p = 1; cur.i = (cur.i + 1) % CERQUES.length; if (cur.i === 0) cur.voltes++; }
  }
  cerca.finsA = `${CERQUES[cur.i % CERQUES.length]}:${cur.p}`; cerca.voltes = cur.voltes;
  cat.cerca = cur; st.cerca = cerca;
  log(`comunitat: llavors, oficials i ${cerca.pagines} pàgines de cerca (${cerca.desDe} → ${cerca.finsA}${cerca.tallada ? ", tallada per un 429" : ""}) → ${tours.size} tornejos al catàleg`);
  desa();
  // 4. Creadors amb tornejos a Espanya (bola de neu fins que no n'apareguin de nous)
  for (let volta = 1; volta <= 4; volta++) {
    const pendents = [...creadorsEspanyols(tours).keys()].filter(o => !(cat.creadors[o] && cat.creadors[o].volta === exec));
    if (!pendents.length) break;
    for (const o of pendents) {
      const conegutsAbans = new Set(tours.keys());
      let p = 1, pagines = 0, ok = true;
      while (p && p <= maxPaginesCreador) {
        const j = await li.json(`https://lichess.org/api/broadcast/by/${encodeURIComponent(o)}?page=${p}`);
        if (!j || j._429) { ok = false; break; }
        const l = j.currentPageResults || [];
        for (const x of l) afegeix(x.tour || x, { grup: nomGrup(x.group) });
        pagines++;
        // de més nou a més vell: si ja ho coneixíem tot d'aquesta pàgina i el creador ja s'havia recorregut, prou
        const tots = l.every(x => conegutsAbans.has((x.tour || x).id));
        p = l.length && !(tots && cat.creadors[o]) ? j.nextPage : null;
      }
      if (ok || !cat.creadors[o]) cat.creadors[o] = { volta: exec, pagines };
    }
    log(`comunitat: volta ${volta}, ${pendents.length} creadors → ${tours.size} tornejos`);
  }
  // 5. Baixada dels PGN dels candidats
  const ids = candidats(tours), ara = Date.now();
  for (const id of ids) {
    const f = `${DIR}/t/${id}.pgn`;
    if (!calBaixar(tours.get(id), fs.existsSync(f) ? cat.baixats[id] : 0, ara)) continue;
    const pgn = await li.text(`https://lichess.org/api/broadcast/${id}.pgn`);
    if (pgn == null || pgn._429) continue;
    fs.writeFileSync(f, pgn);
    cat.baixats[id] = ara; st.baixats++; st.mbBaixats += pgn.length / 1e6;
    if (st.baixats % 25 === 0) { desa(); log(`comunitat: ${st.baixats} tornejos baixats`); }
  }
  st.mbBaixats = Math.round(st.mbBaixats);
  cat.execucio = exec;
  desa();
  const arxius = ids.filter(id => fs.existsSync(`${DIR}/t/${id}.pgn`)).map(id => `${DIR}/t/${id}.pgn`);
  const vals = [...tours.values()];
  const cataleg = { tornejos: tours.size, nous: tours.size - abans, oficials: vals.filter(t => t.tier).length, comunitat: vals.filter(t => !t.tier).length,
    ambRondes: vals.filter(t => t.r).length, espanya: vals.filter(t => t.esp).length };
  const perCreador = Object.fromEntries(creadorsEspanyols(tours));
  const res = { tornejos: tours.size, candidats: ids.length, arxius: arxius.length, cataleg, creadors: Object.keys(perCreador).length, perCreador, ...st };
  log("comunitat:", JSON.stringify({ ...res, perCreador: undefined, cerca: { pagines: st.cerca.pagines, voltes: st.cerca.voltes, tallada: !!st.cerca.tallada } }));
  detall("comunitat, creadors: " + JSON.stringify(perCreador));
  detall("comunitat, tornejos:\n" + ids.map(id => { const t = tours.get(id); return `  ${t.d} ${id} ${t.owner} | ${t.nom}`; }).sort().join("\n"));
  return { arxius, resum: res, tours };
}
