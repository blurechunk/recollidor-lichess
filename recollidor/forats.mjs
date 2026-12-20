// Recol·lector · recupera de l'API de Lichess els dies que falten als arxius mensuals oficials (FORATS, forats-lib.mjs).
// Per a cada forat: calendari de retransmissions del mes i de l'anterior → una ronda de cada torneig → fitxa
// (/api/broadcast/-/-/<ronda>: tier, dates i les seccions del grup) → tornejos oficials que es juguen dins del forat →
// PGN de cada torneig (/api/broadcast/<id>.pgn), del qual es desen només les partides d'aquells dies.
// Es fa un sol cop i es queda a <DIR> (dins de /tmp/lichess-comunitat, que ja és a la memòria de GitHub: una carpeta
// nova canviaria la clau de la memòria i ho tornaria a baixar tot, 16 des.). El progrés es desa a mesura que avança
// (fitxes.json): si s'acaba el temps (TEMPS_MAX) o Lichess falla, l'execució següent continua on s'havia quedat.
// Crides pel client únic de Lichess (lichess-client.mjs): calendari = «web», fitxes = «fitxa» (amb el token), PGN = «pgn».
import fs from "node:fs";
import { clientLichess } from "./lichess-client.mjs";
import { FORATS, rondesDelCalendari, tourAlForat, partidesDelForat } from "./forats-lib.mjs";

export const INTENTS_MAX = 3;         // execucions en què es prova un torneig que no es deixa baixar de cap manera
export const TEMPS_MAX = 75 * 60e3;   // per execució (el treball sencer de juliol del 2026 en fa ~90: es fa en dues nits)

export async function recullForats({ DIR, log = console.log, detall = log, forats = FORATS, tempsMax = TEMPS_MAX, li = null, pausa = 800, espera429 = 65000, esperaError = 5000 }) {
  li = li || clientLichess({ escala: pausa ? 1 : 0, espera429, esperaError, log });
  fs.mkdirSync(DIR, { recursive: true });
  const t0 = Date.now(), temps = () => Date.now() - t0 > tempsMax;
  const st = { baixats: 0, partides: 0 };
  // null: no hi és o ha fallat (es tornarà a provar la vegada següent); el límit o el pressupost també compten com a fallada
  const get = async (u, text) => { const x = text ? await li.text(u) : await li.json(u); return x == null || x._429 ? null : x; };
  const dia = ms => new Date(ms).toISOString().slice(0, 10);
  const mesDies = (d, n) => dia(Date.parse(d + "T12:00:00Z") + n * 864e5);
  async function perRondes(id, forat) {
    const j = await get(`https://lichess.org/api/broadcast/${id}`);
    const rondes = (j && j.rounds) || [];
    if (!rondes.length) return null;
    const parts = [];
    let fallades = 0;
    for (const r of rondes) {
      // les rondes clarament fora del forat no cal baixar-les (partidesDelForat ja filtra per la data de cada partida)
      if (r.startsAt && (dia(r.startsAt) < mesDies(forat.de, -2) || dia(r.startsAt) > mesDies(forat.a, 1))) continue;
      const x = await get(`https://lichess.org/api/broadcast/round/${r.id}.pgn`, true);
      if (x == null) { fallades++; continue; }   // 18 des.: alguna ronda falla sempre; es queden les altres
      parts.push(x);
    }
    if (!parts.length) return null;
    st.perRondes = (st.perRondes || 0) + 1;
    if (fallades) st.rondesFallades = (st.rondesFallades || 0) + fallades;
    return parts.join("\n\n");
  }
  const arxius = [], resum = {};
  for (const forat of forats) {
    const dir = `${DIR}/${forat.mes}`;
    fs.mkdirSync(dir, { recursive: true });
    const fFet = `${dir}/fet.json`, fFitxes = `${dir}/fitxes.json`;
    if (fs.existsSync(fFet)) {   // ja recuperat en una execució anterior
      const r = JSON.parse(fs.readFileSync(fFet, "utf8"));
      arxius.push(...r.arxius.filter(f => fs.existsSync(f)));
      resum[forat.mes] = { ...r.resum, de: "memòria" };
      continue;
    }
    // Progrés desat: rondes del calendari, fitxes mirades (id → {nom, al} o null) i PGN ja fets (id → partides)
    let p = { rondes: [], rondesMirades: [], fitxes: {}, pgn: {} };
    try { p = Object.assign(p, JSON.parse(fs.readFileSync(fFitxes, "utf8"))); } catch {}
    const desa = () => fs.writeFileSync(fFitxes, JSON.stringify(p));
    // 1. Calendari del mes i de l'anterior (un torneig que comença abans pot acabar dins del forat)
    if (!p.rondes.length) {
      const [any, mes] = forat.mes.split("-").map(Number);
      const anterior = mes === 1 ? [any - 1, 12] : [any, mes - 1];
      const rondes = new Set();
      for (const [a, m] of [anterior, [any, mes]]) {
        const html = await get(`https://lichess.org/broadcast/calendar/${a}/${m}`, true);
        if (html) for (const id of rondesDelCalendari(html)) rondes.add(id);
      }
      p.rondes = [...rondes]; desa();
    }
    // 2. Fitxa de cada torneig i de les seccions del seu grup
    const mirades = new Set(p.rondesMirades);
    const mira = t => { p.fitxes[t.id] = { nom: t.name || "", al: tourAlForat(t, forat) }; };
    let n = 0;
    for (const rid of p.rondes) {
      if (mirades.has(rid)) continue;
      if (temps()) break;
      const j = await get(`https://lichess.org/api/broadcast/-/-/${rid}`);
      if (j && j.tour) {
        if (!p.fitxes[j.tour.id]) mira(j.tour);
        for (const s of (j.group && j.group.tours) || []) {
          if (p.fitxes[s.id]) continue;
          const js = await get(`https://lichess.org/api/broadcast/${s.id}`);
          if (js && js.tour) mira(js.tour);
        }
      }
      if (j) { mirades.add(rid); p.rondesMirades = [...mirades]; }
      if (++n % 25 === 0) desa();
    }
    desa();
    const alForat = Object.entries(p.fitxes).filter(([, f]) => f.al);
    const fitxesFetes = mirades.size === p.rondes.length && p.rondes.length > 0;
    log(`forats ${forat.mes}: ${p.rondes.length} tornejos al calendari (${mirades.size} mirats), ${Object.keys(p.fitxes).length} amb les seccions, ${alForat.length} d'oficials entre el ${forat.de} i el ${forat.a}`);
    // 3. PGN de cada torneig, només els dies del forat
    for (const [id, f] of alForat) {
      if (id in p.pgn || temps()) continue;
      let pgn = await get(`https://lichess.org/api/broadcast/${id}.pgn`, true);
      // 16 i 18 des.: dos tornejos es tallaven sempre a mitja baixada sencera → ronda a ronda, només les del forat
      if (pgn == null) pgn = await perRondes(id, forat);
      if (pgn == null) {
        // es tornarà a provar la vegada següent; després de INTENTS_MAX execucions, es deixa estar (no torna a costar temps)
        p.intents = p.intents || {}; p.intents[id] = (p.intents[id] || 0) + 1;
        st.fallats = (st.fallats || []).concat(id);
        detall(`   ${id} no s'ha pogut baixar (ni sencer ni per rondes; intent ${p.intents[id]} de ${INTENTS_MAX}) · ${f.nom}`);
        if (p.intents[id] >= INTENTS_MAX) { p.pgn[id] = 0; st.deixats = (st.deixats || 0) + 1; }
        desa(); continue;
      }
      const bo = partidesDelForat(pgn, forat);
      const k = bo ? (bo.match(/^\[Event /gm) || []).length : 0;
      if (bo) fs.writeFileSync(`${dir}/${id}.pgn`, bo);
      p.pgn[id] = k; st.baixats++; desa();
      if (k >= 30) detall(`   ${id} ${k} partides · ${f.nom}`);
    }
    const fitxers = Object.entries(p.pgn).filter(([, k]) => k > 0).map(([id]) => `${dir}/${id}.pgn`).filter(x => fs.existsSync(x));
    const partides = Object.values(p.pgn).reduce((s, k) => s + k, 0);
    st.partides += partides;
    const r = { calendari: p.rondes.length, tornejos: Object.keys(p.fitxes).length, alForat: alForat.length, baixats: Object.keys(p.pgn).length, ambPartides: fitxers.length, partides };
    const complet = fitxesFetes && alForat.every(([id]) => id in p.pgn);
    if (complet) fs.writeFileSync(fFet, JSON.stringify({ arxius: fitxers, resum: r }));
    arxius.push(...fitxers);   // el que ja hi ha es fa servir encara que no s'hagi acabat
    resum[forat.mes] = { ...r, complet };
    log(`forats ${forat.mes}: ${partides} partides de ${fitxers.length} tornejos${complet ? "" : " (no acabat: continuarà la vegada següent)"}`);
  }
  log("forats:", JSON.stringify({ ...st, resum }));
  return { arxius, resum: { ...st, perForat: resum } };
}
