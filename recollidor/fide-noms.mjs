// Recol·lector · llista de FIDE via l'API de Lichess (16 des. 2026).
// GitHub no arriba a ratings.fide.com, però sí a Lichess, que té una còpia de la llista de FIDE:
//  1. any de naixement dels jugadors per als quals la protecció de l'Elo depèn de si eren joves (/api/fide/player/<id>);
//  2. número FIDE dels noms que surten en rondes jugades a Espanya i que no surten mai amb número a cap partida
//     (/api/fide/player?q=<paraules>: només paraules senceres, com a molt 30 resultats; p. ex. «Anna Puig Roca»).
// Lichess en dona com a molt 30 i no per rellevància: si en dona 30 (ple), pot haver-n'hi més amb el mateix nom, i
// no s'assigna (homònims possibles; p. ex. «Lopez Lopez, Jose»).
// Cua única ordenada per partides afectades (anys i noms barrejats).
// Memòria a <DIR>/fide.json (dins de /tmp/lichess-comunitat, que ja és a la memòria de GitHub: una carpeta nova canviaria
// la clau i ho tornaria a baixar tot). Els jugadors no es tornen a demanar mai; un nom sense cap jugador que hi encaixi es
// torna a buscar al cap de REPETEIX_DIES (pot haver entrat a la llista). Com a molt TEMPS_MAX per execució: el que
// queda es fa la vegada següent. Crides pel client únic de Lichess (lichess-client.mjs, tipus «fide»: aquests punts són
// «Anon» a Lichess i el token no hi fa res; si Lichess diu 429, s'espera i el tipus «fide» va més a poc a poc).
import fs from "node:fs";
import { clientLichess } from "./lichess-client.mjs";
import { nomNorm, cercaFideDe } from "./lichess-lib.mjs";

export const TEMPS_MAX = 30 * 60e3;
export const REPETEIX_DIES = 60;

// Jugador en format curt (el que es desa): {id, n (nom), f (federació), y (any), s (Elo estàndard)}
const curt = p => ({ id: String(p.id), n: String(p.name || ""), f: p.federation || "", y: p.year || 0, s: p.standard || 0 });

export async function fideNoms({ DIR, candidats = [], anys = [], log = console.log, tempsMax = TEMPS_MAX, li = null, pausa = 800, espera429 = 65000, esperaError = 5000, ara = Date.now() }) {
  li = li || clientLichess({ escala: pausa ? 1 : 0, espera429, esperaError, log });
  fs.mkdirSync(DIR, { recursive: true });
  const fitxer = `${DIR}/fide.json`;
  let mem = { jugadors: {}, cerques: {} };
  try { mem = Object.assign(mem, JSON.parse(fs.readFileSync(fitxer, "utf8"))); } catch {}
  const t0 = Date.now(), temps = () => Date.now() - t0 > tempsMax;
  const st = { jugadorsNous: 0, cerquesNoves: 0, pendentsAnys: 0, pendentsCerques: 0 };
  let aturat = false;
  // null: no existeix (404); undefined: ha fallat o Lichess limita (es tornarà a provar la vegada següent)
  async function get(u) {
    const x = await li.json(u);
    if (x && x._429) { if (!li.queda("fide")) aturat = true; return undefined; }
    return x;
  }
  let canvis = 0;
  const desa = () => { fs.writeFileSync(fitxer, JSON.stringify(mem)); canvis = 0; };
  // Una sola cua: anys de naixement i noms, primer els que afecten més partides (n). Admet també textos sols (n = 0).
  const vell = ara - REPETEIX_DIES * 864e5;
  const cua = [
    ...anys.map(x => typeof x === "object" ? { any: String(x.id), n: x.n || 0 } : { any: String(x), n: 0 }),
    ...candidats.map(x => typeof x === "object" ? { nom: x.nom, n: x.n || 0 } : { nom: x, n: 0 }),
  ].sort((x, y) => y.n - x.n);
  const fets = new Set();
  for (const t of cua) {
    if (t.any) {   // any de naixement
      const id = t.any;
      if (mem.jugadors[id] || fets.has("a" + id)) continue;
      fets.add("a" + id);
      if (temps() || aturat) { st.pendentsAnys++; continue; }
      const j = await get(`https://lichess.org/api/fide/player/${id}`);
      if (j === undefined) { st.pendentsAnys++; continue; }
      mem.jugadors[id] = j ? curt(j) : { id, n: "", f: "", y: 0, s: 0 };
      st.jugadorsNous++;
    } else {       // nom que no surt mai amb número
      const q = cercaFideDe(t.nom);
      if (!q || fets.has("q" + q)) continue;
      fets.add("q" + q);
      const c = mem.cerques[q];
      if (c && "ple" in c && (c.r.length || c.t > vell)) continue;   // (les desades sense «ple» són d'una prova: es tornen a fer)
      if (temps() || aturat) { st.pendentsCerques++; continue; }
      const j = await get(`https://lichess.org/api/fide/player?q=${encodeURIComponent(q)}`);
      if (j === undefined) { st.pendentsCerques++; continue; }
      const l = Array.isArray(j) ? j : (j && (j.currentPageResults || j.players)) || [];
      // es desen només els que poden encaixar (amb totes les paraules del nom): els altres resultats no serveixen
      const w = q.split(" ");
      mem.cerques[q] = { t: ara, ple: l.length >= 30, r: l.filter(x => { const kx = nomNorm(x.name); return kx && w.every(y => kx.split(" ").includes(y)); }).map(curt) };
      st.cerquesNoves++;
    }
    if (++canvis >= 25) desa();
  }
  desa();
  st.aturat = aturat;
  st.minuts = Math.round((Date.now() - t0) / 6e3) / 10;
  st.jugadors = Object.keys(mem.jugadors).length; st.cerques = Object.keys(mem.cerques).length;
  log("fide:", JSON.stringify(st));
  return { jugadors: mem.jugadors, cerques: mem.cerques, resum: st };
}
