// Recol·lector · retransmissions de Lichess → base central (files «f<FIDE>:li» de D1): arxius mensuals oficials
// (database.lichess.org) i retransmissions de la comunitat jugades a Espanya (comunitat.mjs), CC BY-SA 4.0.
// Partides sense número FIDE: s'assignen pel nom (lichess-lib.mjs, nouMapaNoms; noms que no surten mai amb número:
// llista de FIDE via Lichess, fide-noms.mjs; protecció de l'Elo per data, eloQuadra).
//   MODE=prova   (per defecte) ho calcula tot i escriu un informe; no escriu res a D1
//   MODE=escriu  escriu a D1 les files que han canviat (cal PORTA i la identificació de GitHub)
//   NOMES=llista de números FIDE separats per comes → només aquestes files (per provar a poc a poc)
// Corre en un repo PÚBLIC (fase C, 20 des.): al registre només hi van xifres (nomesXifres). L'informe sencer (noms de
// tornejos, mostres, detalls) es desa a la D1 (m:li:informe) i el llegeix el workflow del repo privat. Les llavors del
// club (retransmissions que l'eina ja ha decidit, creadors de la comunitat) també són a la D1 (m:li:llavors).
// Les files són a la mateixa base D1 que l'índex de bases, però amb claus pròpies («:li»): l'eina v56 no les llegeix i
// els entrenadors no les poden tocar (l'eina mai no escriu claus amb «:»). Detall a claude/pla-maxim-partides.md.
import fs from "node:fs";
import { UA, llegeixPgn, espIds, fideDe, empaqueta, desempaqueta, empremta, nomesXifres } from "./comu.mjs";
import { partidaCompacta, data, dataCompleta, clauDup, rondaDe, nouComptePoblacio, construeixFiles, canvis, nouMapaNoms, LLOC_INTERNET, triaFide, cercaFideDe } from "./lichess-lib.mjs";
import { fideNoms } from "./fide-noms.mjs";
import { recullComunitat } from "./comunitat.mjs";
import { recullForats } from "./forats.mjs";
import { recullMes } from "./mes-en-curs.mjs";
import { clientLichess } from "./lichess-client.mjs";
import { filaCataleg } from "./comunitat-lib.mjs";
import { nouAplegaTornejos, completaCataleg, desaTours } from "./cataleg-arxiu.mjs";
import { d1, teAcces } from "./d1.mjs";
import { preparaC2, provaMulti, llegeixEstatC2, nouRegistreC2, escriuC2 } from "./c2.mjs";
import { cobertura } from "./c2-lib.mjs";
import { FONT_OFICIAL, FONT_COMUNITAT } from "./fonts-lib.mjs";
import { nitBona } from "./ja-feta.mjs";
import { desaRegistre, resumLichess } from "./registre.mjs";

const MODE = process.env.MODE === "escriu" ? "escriu" : "prova";
const NOMES = !process.env.NOMES ? null : new Set(process.env.NOMES.split(/[ ,]+/).map(fideDe).filter(Boolean));
const DIR = "/tmp/lichess-arxius";
const TS = Math.floor(Date.now() / 1000);
const t0 = Date.now();
const informe = { generat: new Date().toISOString(), mode: MODE, nomes: NOMES ? [...NOMES].length : null };
const mem = () => Math.round(process.memoryUsage().heapUsed / 1e6);
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s, ${mem()} MB]`, ...a);
// Detalls amb noms (tornejos, creadors): no van al registre públic, sinó a l'informe de la D1 (DETALL=1 també els mostra)
const detalls = [];
const detall = (...a) => { const t = a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" "); if (detalls.length < 3000) detalls.push(t.slice(0, 300000)); if (process.env.DETALL === "1") log(...a); };
const db = teAcces() ? d1() : null;
if (MODE === "escriu" && !db) throw new Error("MODE=escriu sense accés a la base (PORTA i identificació de GitHub)");

// Llavors (a la D1, m:li:llavors = {cataleg: [ids], comunitat: [ids]}; les puja el workflow del repo privat). Sense D1
// o sense la fila, els arxius locals si n'hi ha (proves); si no, cap.
let llavors = { cataleg: [], comunitat: [] };
{
  let de = "cap";
  try { const f = db && (await db.llegeix(["m:li:llavors"])).get("m:li:llavors"); if (f) { llavors = Object.assign(llavors, desempaqueta(f.d)); de = "D1"; } }
  catch (e) { log("D1: no s'han pogut llegir les llavors: " + String(e.message || e).slice(0, 200)); }
  if (de === "cap") for (const k of ["cataleg", "comunitat"]) {
    try { llavors[k] = JSON.parse(fs.readFileSync(new URL(`./llavors-${k}.json`, import.meta.url), "utf8")); de = "arxius locals"; } catch {}
  }
  informe.llavors = { de, cataleg: llavors.cataleg.length, comunitat: llavors.comunitat.length };
  log(`llavors (${de}): ${llavors.cataleg.length} del catàleg, ${llavors.comunitat.length} de la comunitat`);
}

// Client únic de Lichess per a totes les crides a l'API (comunitat, forats i FIDE), amb el token del secret LICHESS_TOKEN
const li = clientLichess({ token: process.env.LICHESS_TOKEN, log, pressupost: { cerca: { crides: 40 } } });
informe.tokenLichess = await li.comprovaToken();
log("Lichess: " + (informe.tokenLichess.token ? "amb token" + (informe.tokenLichess.noComprovat ? " (no s'ha pogut comprovar)" : "") : informe.tokenLichess.rebutjat ? "token REBUTJAT per Lichess: sense token" : "sense token"));

// 1. Llista i baixada dels arxius (un cop; es llegeixen dues vegades del disc)
fs.mkdirSync(DIR, { recursive: true });
const llista = await (await fetch("https://database.lichess.org/broadcast/list.txt", { headers: { "User-Agent": UA } })).text();
const urls = llista.split(/\s+/).filter(u => /lichess_db_broadcast_\d{4}-\d{2}\.pgn\.zst$/.test(u)).sort();
const mesos = urls.map(u => u.match(/(\d{4}-\d{2})\.pgn/)[1]);
log(`${urls.length} arxius mensuals (${mesos[0]} → ${mesos.at(-1)})`);
const { execFileSync } = await import("node:child_process");
for (const u of urls) {
  const desti = `${DIR}/${u.split("/").pop()}`;
  if (!fs.existsSync(desti)) execFileSync("curl", ["-sfL", "--retry", "4", "-A", UA, "-o", desti, u]);
}
informe.mesos = mesos;
informe.mbArxius = Math.round(urls.reduce((s, u) => s + fs.statSync(`${DIR}/${u.split("/").pop()}`).size, 0) / 1e6);
log(`baixats: ${informe.mbArxius} MB`);
// Retransmissions de la comunitat (no surten als arxius mensuals): un PGN per torneig (COMUNITAT=0 per saltar-les)
let comunitat = [], toursCataleg = null;
if (process.env.COMUNITAT !== "0") {
  const r = await recullComunitat({ DIR: "/tmp/lichess-comunitat", llavors: llavors.comunitat, log, detall, li });
  comunitat = r.arxius; informe.comunitat = r.resum; toursCataleg = r.tours;
}
// Dies que falten als arxius oficials (16 des.: del 25 al 31 de juliol del 2026), recuperats de l'API (FORATS=0 per saltar-ho)
let forats = [];
if (process.env.FORATS !== "0") {
  const r = await recullForats({ DIR: "/tmp/lichess-comunitat/forats", log, detall, li });
  forats = r.arxius; informe.forats = r.resum;
}
// Tornejos oficials del mes en curs (encara no són a cap arxiu mensual; fase C, 20 des.; MES=0 per saltar-ho)
let delMes = [];
if (toursCataleg && process.env.MES !== "0") {
  try { const r = await recullMes({ DIR: "/tmp/lichess-comunitat/mes", tours: toursCataleg, darrerMes: mesos.at(-1), li, log }); delMes = r.arxius; informe.mesEnCurs = r.resum; }
  catch (e) { informe.mesEnCurs = { error: String(e.message || e).slice(0, 300) }; log("mes en curs: error " + informe.mesEnCurs.error); }
}
// Primer els arxius oficials (els seus forats i el mes en curs) i després la comunitat (si una partida és a tots dos
// llocs, es queda l'oficial; si és a l'arxiu i al mes en curs, la de l'arxiu)
const fonts = [...urls.map(u => `zstd -dc "${DIR}/${u.split("/").pop()}"`), ...forats.map(f => `cat "${f}"`), ...delMes.map(f => `cat "${f}"`), ...comunitat.map(f => `cat "${f}"`)];
const N_OFICIALS = urls.length + forats.length + delMes.length;
const llegeixMes = (ordre, cb) => llegeixPgn(ordre, cb);

// 2. Primera passada: quines rondes es juguen a Espanya (part de jugadors ESP) i qui hi juga habitualment
const ESP = espIds();
const pob = nouComptePoblacio();
const noms = nouMapaNoms();   // nom → número FIDE (per a les partides retransmeses sense número)
const etiquetes = new Map();
let total = 0;
// Diagnòstic per mes (15 des.: a la prova del forat, l'agost del 2025 sortia gairebé buit a l'arxiu central)
const perMes = mesos.map(m => ({ mes: m, llegides: 0, ambFide: 0, senseData: 0, guardades: 0 }));
const dataRonda = new Map();   // ronda → primera data completa vista (per a les partides de la ronda que no en porten)
for (let fi = 0; fi < fonts.length; fi++) {
  const u = fonts[fi], pm = perMes[fi];
  let n = 0;
  await llegeixMes(u, ({ h }) => {
    n++;
    if (pm) { pm.llegides++; if (h.WhiteFideId || h.BlackFideId) pm.ambFide++; }
    const dc = dataCompleta(h);
    if (!dc) { if (pm) pm.senseData++; } else { const rd = rondaDe(h); if (rd && !dataRonda.has(rd)) dataRonda.set(JSON.parse(JSON.stringify(rd)), JSON.parse(JSON.stringify(dc))); }   // còpies: no retenir el bloc del fitxer
    if (n <= 3) for (const k of Object.keys(h)) etiquetes.set(k, (etiquetes.get(k) || 0) + 1);
    const wf = fideDe(h.WhiteFideId), bf = fideDe(h.BlackFideId);
    if (wf || bf) {   // data de la partida, per a la protecció de l'Elo per data (la de la ronda encara no se sap: el mes de l'arxiu)
      if (!dc && fi < urls.length) h._dataMes = mesos[fi].replace("-", ".") + ".??";
      const d = data(h);
      noms.afegeix(h.White, wf, h.WhiteElo, d); noms.afegeix(h.Black, bf, h.BlackElo, d);
    }
    pob.afegeix(rondaDe(h), wf, bf, ESP);
  });
  total += n;
}
informe.noms = noms.mida;
const { habituals, espanyoles, poblacio } = pob.tria(ESP);
informe.partides = total;
informe.etiquetes = Object.fromEntries([...etiquetes].sort((a, b) => b[1] - a[1]));
informe.rondes = pob.rondes.size; informe.rondesEspanyoles = espanyoles; informe.habitualsNoEsp = habituals.size;
log(`primera passada: ${total} partides, ${informe.rondes} rondes, ${espanyoles} jugades a Espanya, ${habituals.size} estrangers habituals`);
// Data de les partides que no en porten (la d'una altra partida de la ronda o el mes de l'arxiu): passades 1b i 2
const posaData = (h, i) => { if (!dataCompleta(h)) { const rd = rondaDe(h); if (rd && dataRonda.has(rd)) h._dataRonda = dataRonda.get(rd); else if (i < urls.length) h._dataMes = mesos[i].replace("-", ".") + ".??"; } };

// 2b. Passada 1b (16 des.): costats sense número FIDE. Quins noms no surten mai amb
// número en rondes jugades a Espanya (comptant també els noms que sí que s'assignen; o retransmissions de la comunitat), i
// quins números necessiten l'any de naixement per a la protecció de l'Elo. Es busquen a la llista de FIDE via Lichess.
const extra = new Map();      // ronda → [costats sense número, dels quals ESP pel nom]
const candRonda = new Map();  // ronda → Map(paraules de la cerca → {nom, n})
const rondesComunitat = new Set();
const st1b = { costats: 0, assignats: 0, elo: 0, ambigus: 0, desconeguts: 0, curts: 0 };
for (let i = 0; i < fonts.length; i++) {
  const esCom = i >= N_OFICIALS;
  await llegeixMes(fonts[i], ({ h }) => {
    if (fideDe(h.WhiteFideId) && fideDe(h.BlackFideId)) return;
    posaData(h, i);
    const rd = rondaDe(h), d = data(h);
    if (!rd) return;
    if (esCom && !rondesComunitat.has(rd)) rondesComunitat.add(JSON.parse(JSON.stringify(rd)));
    for (const [nom, fid, elo] of [[h.White, h.WhiteFideId, h.WhiteElo], [h.Black, h.BlackFideId, h.BlackElo]]) {
      if (fideDe(fid)) continue;
      st1b.costats++;
      let x = extra.get(rd); if (!x) extra.set(JSON.parse(JSON.stringify(rd)), x = [0, 0]);
      x[0]++;
      const f = noms.resol(nom, elo, d);
      if (f === "elo") { st1b.elo++; continue; }
      if (f) { st1b.assignats++; if (ESP.has(f)) x[1]++; continue; }
      if (noms.conegut(nom)) { st1b.ambigus++; continue; }
      const q = cercaFideDe(nom);
      if (!q) { st1b.curts++; continue; }
      st1b.desconeguts++;
      let c = candRonda.get(rd); if (!c) candRonda.set(JSON.parse(JSON.stringify(rd)), c = new Map());
      const y = c.get(q); if (y) y.n++; else c.set(JSON.parse(JSON.stringify(q)), { nom: JSON.parse(JSON.stringify(nom)), n: 1 });
    }
  });
}
// rondes jugades a Espanya, comptant tots els costats (amb número i sense) i els ESP pel nom
const cands = new Map();   // paraules → {nom, n}
let rondesEsp1b = 0;
for (const [rd, c] of candRonda) {
  const r = pob.rondes.get(rd) || { n: 0, esp: 0 }, x = extra.get(rd) || [0, 0];
  const tot = r.n + x[0], esp = r.esp + x[1];
  if (!rondesComunitat.has(rd) && !(tot >= 6 && esp / tot >= 0.25)) continue;
  rondesEsp1b++;
  for (const [q, y] of c) { const z = cands.get(q); if (z) z.n += y.n; else cands.set(q, { nom: y.nom, n: y.n }); }
}
pob.rondes.clear(); extra.clear(); candRonda.clear();   // ja no calen (memòria)
const candidats = [...cands.values()].sort((a, b) => b.n - a.n);
informe.passada1b = { ...st1b, rondesAmbDesconeguts: rondesEsp1b, candidats: candidats.length, partidesCandidats: candidats.reduce((s, x) => s + x.n, 0), senseAny: noms.senseAny.size,
  candidatsTop: candidats.slice(0, 40).map(x => [x.nom, x.n]) };
log(`passada 1b: ${st1b.costats} costats sense número (${st1b.assignats} pel nom, ${st1b.elo} fora per l'Elo, ${st1b.ambigus} ambigus); ${candidats.length} noms desconeguts en rondes jugades a Espanya; ${noms.senseAny.size} números sense any de naixement`);

// 2c. Llista de FIDE via Lichess: anys de naixement i números dels noms desconeguts. FIDE=0 només salta les crides: els
// resultats ja desats es fan servir igual (20 des.: abans també els saltava, i l'execució 50628608381 va esborrar 12 files)
const nousEsp = new Set(), perFideIds = new Set();
{
  // anys: només dels jugadors de la població (els únics que es desen), primer els que afecten més partides
  const anys = [...noms.senseAny].filter(([f]) => poblacio.has(f)).map(([id, n]) => ({ id, n }));
  informe.passada1b.anysPoblacio = anys.length;
  const r = await fideNoms({ DIR: "/tmp/lichess-comunitat/fide", candidats, anys, log, li, ...(process.env.FIDE === "0" ? { tempsMax: -1 } : {}) });
  for (const [id, j] of Object.entries(r.jugadors)) noms.posaAny(id, j.y);
  const sf = { trobats: 0, homonims: 0, senseCap: 0, perBuscar: 0, mostra: [] };
  for (const c of candidats) {
    const x = r.cerques[cercaFideDe(c.nom)];
    if (!x) { sf.perBuscar++; continue; }
    const p = triaFide(x.r.map(y => ({ id: y.id, name: y.n, federation: y.f, year: y.y, standard: y.s })), c.nom, x.ple);
    if (!p) { if (x.r.some(y => y.n)) sf.homonims++; else sf.senseCap++; continue; }
    if (noms.afegeixFide(c.nom, { id: p.id, any: p.year, elo: p.standard })) {
      sf.trobats++; perFideIds.add(String(p.id));
      if (p.federation === "ESP") nousEsp.add(String(p.id));
      if (sf.mostra.length < 40) sf.mostra.push([c.nom, c.n, p.id, p.name, p.federation, p.year]);
    }
  }
  informe.fide = { ...r.resum, ...sf };
  log(`fide: ${sf.trobats} noms trobats a la llista de FIDE, ${sf.homonims} amb homònims, ${sf.senseCap} sense cap jugador, ${sf.perBuscar} per buscar (execucions següents)`);
}
// 2c. v63 (21 des.): plantilles dels tornejos que carreguen els entrenadors (taula «ac» de la D1, worker-7). Els seus
// números FIDE entren al cens i els seus noms (tal com surten a Chess-results) ajuden l'assignació pel nom.
const delClub = new Set(), plantilles = [];
if (db && process.env.CLUB !== "0") {
  try {
    const r = await db.query("SELECT t, nom, pl FROM ac WHERE ts > ?", [Math.floor(Date.now() / 1000) - 365 * 86400]);
    let afegits = 0;
    for (const x of r.results || []) {
      const pl = JSON.parse(x.pl || "[]");
      plantilles.push({ t: x.t, nom: x.nom, pl });
      for (const [f, n, , , , elo] of pl) if (f) { delClub.add(f); if (n && noms.afegeixFide(n, { id: f, elo: +elo || 0 })) afegits++; }
    }
    informe.club = { tornejos: plantilles.length, jugadors: plantilles.reduce((s, x) => s + x.pl.length, 0), ambFide: delClub.size, nomsNous: afegits };
    log(`club: ${plantilles.length} tornejos apuntats, ${delClub.size} jugadors amb número FIDE (${afegits} noms nous per a l'assignació)`);
  } catch (e) { if (!/no such table/i.test(String(e.message || e))) log("club: no s'han pogut llegir les plantilles (" + String(e.message || e).slice(0, 160) + ")"); }
}
const esPob = f => poblacio.has(f) || nousEsp.has(f) || delClub.has(f);

// 3a. Fase C2 (21 des.): cada partida un sol cop a la D1 (taules pt/jp/jv; c2.mjs). Totes les partides de totes les
// rondes, no només les del cens. Aquí es llegeix què hi ha a la D1; la segona passada hi compara cada partida.
// C2=0 per saltar-ho. En mode prova, només es compta (no s'escriu res).
const C2_ACTIU = process.env.C2 !== "0" && !!db;
let c2 = null;
if (C2_ACTIU) {
  try {
    let estat = new Map(); const estatF = new Map();
    try { estat = await llegeixEstatC2(db, { log, estatF }); } catch (e) { if (!/no such table/i.test(String(e.message || e))) throw e; }
    informe.c2 = { estatD1: estat.size, multi: await provaMulti(db) };
    if (!informe.c2.multi) log("C2: la D1 no accepta diverses sentències en una crida: no s'escriurà res a les taules noves");
    fs.mkdirSync("/tmp/lichess-c2", { recursive: true });
    c2 = nouRegistreC2({ estat, estatF, fitxer: "/tmp/lichess-c2/partides.ndjson" });
    log(`C2: ${estat.size} partides a la D1`);
  } catch (e) { informe.c2 = { error: String(e.message || e).slice(0, 300) }; log("C2: error en llegir la D1: " + informe.c2.error); }
}

// 3. Segona passada: partides (amb jugades) on juga algú de la població (i, per a la C2, totes)
const perJugador = new Map(), vistes = new Set();
let guardades = 0, senseJugades = 0, repetides = 0, perNom = 0, perNomElo = 0, perFide = 0, deComunitat = 0;
const mostraNom = [];
const modalitats = {}, aRevisar = new Map(), mostraModalitat = new Set();   // partides en línia / híbrides
const llocs = new Map();
const aplega = nouAplegaTornejos();   // fase B (19 des.): tornejos oficials on juga algú del cens → catàleg
for (let i = 0; i < fonts.length; i++) {
  const esComunitat = i >= N_OFICIALS;
  await llegeixMes(fonts[i], ({ h, mv }) => {
    posaData(h, i);
    const d = data(h);
    let wf = fideDe(h.WhiteFideId), bf = fideDe(h.BlackFideId);
    // sense número FIDE: pel nom, si el mateix nom surt en altres partides amb un sol número
    if (!wf) { wf = noms.resol(h.White, h.WhiteElo, d); if (wf === "elo") { wf = ""; perNomElo++; } else if (wf) { h.WhiteFideId = wf; if (esPob(wf)) { perNom++; if (perFideIds.has(wf)) perFide++; if (mostraNom.length < 40 && Math.random() < 0.002) mostraNom.push([h.White, wf, h.WhiteElo || "", h.BroadcastName || h.Event, d]); } } }
    if (!bf) { bf = noms.resol(h.Black, h.BlackElo, d); if (bf === "elo") { bf = ""; perNomElo++; } else if (bf) { h.BlackFideId = bf; if (esPob(bf)) { perNom++; if (perFideIds.has(bf)) perFide++; } } }
    const qui = [wf, bf].filter(f => f && esPob(f));
    if (!qui.length && !c2) return;
    if (!esComunitat && qui.length) { const dd = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(data(h)); aplega.afegeix(h.BroadcastName || h.Event || "", rondaDe(h), dd ? `${dd[1]}-${dd[2]}-${dd[3]}` : ""); }
    const g = partidaCompacta(h, mv);
    if (!g) { if (qui.length) senseJugades++; return; }
    if (c2) c2.afegeix(g, esComunitat ? FONT_COMUNITAT : FONT_OFICIAL);
    if (!qui.length) return;
    const cl = clauDup(g);
    if (vistes.has(cl)) { repetides++; return; }
    vistes.add(cl); guardades++; if (esComunitat) deComunitat++;
    if (perMes[i]) perMes[i].guardades++;
    if (g[13]) modalitats[g[13]] = (modalitats[g[13]] || 0) + 1;
    else if (LLOC_INTERNET.test(String(h.Site || "").trim())) { const k = g[8].slice(0, 80); aRevisar.set(k, (aRevisar.get(k) || 0) + 1); }
    if (g[13] && mostraModalitat.size < 400) mostraModalitat.add(g[13] + " " + g[8].slice(0, 80));
    { const sl = String(h.Site || "(cap)").slice(0, 40); llocs.set(sl, (llocs.get(sl) || 0) + 1); }   // per decidir com marcar les partides en línia
    if (guardades % 50000 === 0) log(`  … ${guardades} partides (font ${i + 1}/${fonts.length}; ${perNom} pel nom)`);
    for (const f of new Set(qui)) { let l = perJugador.get(f); if (!l) perJugador.set(f, l = []); l.push(g); }
  });
}
informe.perMes = perMes.map(p => [p.mes, p.llegides, p.ambFide, p.senseData, p.guardades]);
dataRonda.clear();
informe.llocs = [...llocs].sort((a, b) => b[1] - a[1]).slice(0, 80);
informe.modalitats = modalitats; informe.aRevisar = [...aRevisar].sort((a, b) => b[1] - a[1]).slice(0, 60); informe.tornejosEnLinia = [...mostraModalitat].sort();
informe.perNom = perNom; informe.perNomElo = perNomElo; informe.perFide = perFide; informe.mostraNom = mostraNom; informe.deComunitat = deComunitat;
informe.guardades = guardades; informe.senseJugades = senseJugades; informe.repetides = repetides; informe.jugadors = perJugador.size;
log(`segona passada: ${guardades} partides de ${perJugador.size} jugadors (${deComunitat} de la comunitat; ${perNom} jugadors posats pel nom, ${perFide} amb la llista de FIDE; ${senseJugades} sense jugades, ${repetides} repetides)`);

// 3b. Catàleg complet (fase B, 19 des.; CATALEG=0 per saltar-ho): llavors del club, tornejos oficials dels arxius on juga
// algú del cens i fitxa completa (rondes i seccions del grup) de cada retransmissió. Detall a cataleg-arxiu.mjs.
if (toursCataleg && process.env.CATALEG !== "0") {
  try {
    informe.catalegComplet = await completaCataleg({ DIR: "/tmp/lichess-comunitat", tours: toursCataleg, tornejos: aplega.llista(), llavors: llavors.cataleg, li, log });
    desaTours("/tmp/lichess-comunitat", toursCataleg);
  } catch (e) { informe.catalegComplet = { error: String(e.message || e).slice(0, 300) }; log("catàleg complet: error " + informe.catalegComplet.error); }
}

// 4. Files
const { files, retallades } = construeixFiles(perJugador, TS);
const mides = files.map(f => f.d.length).sort((a, b) => a - b);
informe.mbFiles = Math.round(mides.reduce((s, x) => s + x, 0) / 1e5) / 10;
informe.filaMitjana = Math.round(informe.mbFiles * 1e6 / Math.max(1, files.length));
informe.filesGrans = files.slice().sort((a, b) => b.d.length - a.d.length).slice(0, 15).map(f => [f.f, f.n, f.d.length]);
informe.retallades = retallades;
log(`files: ${files.length}, ${informe.mbFiles} MB (mitjana ${informe.filaMitjana} B; la més gran ${mides.at(-1)} B)`);

// 5. Escriptura (només MODE=escriu): files canviades respecte de l'estat (m:li:h), esborrats, estat i resum (m:li)
if (db) {
  const prev = await db.llegeix(["m:li:h", "m:li"]);
  const abans = prev.get("m:li:h") ? desempaqueta(prev.get("m:li:h").d).h || {} : {};
  const { escriure, esborrar } = canvis(files, abans, NOMES);
  informe.aEscriure = escriure.length; informe.aEsborrar = esborrar.length; informe.estatAnterior = Object.keys(abans).length;
  log(`D1: estat anterior ${Object.keys(abans).length} files; caldria escriure ${escriure.length} i esborrar ${esborrar.length}`);
  if (MODE === "escriu") {
    const fetes = await db.escriu(escriure.map(x => ({ k: x.k, v: TS, d: x.d })));
    if (esborrar.length) await db.esborra(esborrar.map(f => "f" + f + ":li"));
    const nou = Object.assign({}, abans);
    for (const x of escriure) nou[x.f] = x.h;
    for (const f of esborrar) delete nou[f];
    const resum = { ts: TS, mesos: [mesos[0], mesos.at(-1)], partides: guardades, jugadors: Object.keys(nou).length, parcial: !!NOMES,
      comunitat: deComunitat,
      font: "Retransmissions de Lichess: arxius oficials (database.lichess.org) i de la comunitat (lichess.org), CC BY-SA 4.0" };
    await db.escriu([{ k: "m:li:h", v: TS, d: empaqueta({ ts: TS, h: nou }) }, { k: "m:li", v: TS, d: empaqueta(resum) }]);
    informe.escrites = fetes; informe.resum = resum;
    log(`D1: ${fetes} files escrites, ${esborrar.length} esborrades`);
  }
  // Fase C2: partides noves o canviades a pt/jp/jv (amb límit de temps; el que no s'escrigui surt la vegada següent)
  if (c2) {
    const esborrar = c2.tanca();
    Object.assign(informe.c2, c2.st, { perEsborrar: esborrar.length, fonts: { ...c2.fonts, perCanviar: c2.canvisFonts.length } });
    const complet = !NOMES && process.env.COMUNITAT !== "0" && process.env.FORATS !== "0" && process.env.MES !== "0" && !!delMes && !(informe.mesEnCurs && informe.mesEnCurs.error);
    log(`C2: ${c2.st.noves} noves, ${c2.st.canviades} canviades, ${c2.st.iguals} iguals, ${esborrar.length} per esborrar`);
    if (MODE === "escriu" && informe.c2.multi) {
      try {
        await preparaC2(db);
        const r = await escriuC2({ db, fitxer: "/tmp/lichess-c2/partides.ndjson", ts: TS, temps: (+process.env.C2_MINUTS || 75) * 60e3, log, esborrar, canvisFonts: c2.canvisFonts, complet, total: informe.c2.estatD1 });
        Object.assign(informe.c2, r);
        log(`C2: ${r.escrites} partides escrites${r.tallat ? ` (temps esgotat: ${r.pendents} per a la propera execució)` : ""}, ${r.esborrades} esborrades${r.esborratsAjornats ? ` (${r.esborratsAjornats} ajornades)` : ""}, ${r.jugadors} jugadors posats al dia, ${r.crides} crides`);
      } catch (e) { informe.c2.errorEscriu = String(e.message || e).slice(0, 300); log("C2: error en escriure: " + informe.c2.errorEscriu); }
    }
  }
  // v63: cobertura de les plantilles del club (quants jugadors tenen partides a la base). Detall a la D1, al registre només xifres.
  if (plantilles.length && informe.c2 && !informe.c2.error) {
    try {
      const ids = [...delClub], amb = new Set();
      for (let i = 0; i < ids.length; i += 90) {
        const tros = ids.slice(i, i + 90);
        const r = await db.query("SELECT j FROM jv WHERE n > 0 AND j IN (" + tros.map(() => "?").join(",") + ")", tros);
        for (const x of r.results || []) amb.add(String(x.j));
      }
      informe.cobertura = cobertura(plantilles, amb);
      const cb = informe.cobertura;
      log(`cobertura: ${cb.ambPartides} de ${cb.jugadors} jugadors de les plantilles amb partides a la base (${cb.pct} %); ${cb.ambFide} amb número FIDE; rivals: ${cb.rivalsAmbPartides} de ${cb.rivals}`);
    } catch (e) { log("cobertura: " + String(e.message || e).slice(0, 160)); }
  }
  // Catàleg de retransmissions (taula «bc»): només les que han canviat des de l'última escriptura
  if (toursCataleg) {
    const fCat = "/tmp/lichess-comunitat/cataleg-d1.json";
    let fet = {}; try { fet = JSON.parse(fs.readFileSync(fCat, "utf8")); } catch {}
    const nous = [];
    for (const [id, t] of toursCataleg) { const f = filaCataleg(id, t, 0), e = empremta({ ...f, v: 0 }); if (fet[id] !== e) nous.push([f, e]); }
    informe.catalegD1 = { total: toursCataleg.size, aEscriure: nous.length };
    if (MODE === "escriu" && nous.length) {
      try {
        informe.catalegD1.escrites = await db.escriuCataleg(nous.map(([f]) => ({ ...f, v: TS })));
        for (const [f, e] of nous) fet[f.id] = e;
        fs.writeFileSync(fCat, JSON.stringify(fet));
      } catch (e) { informe.catalegD1.error = String(e.message || e).slice(0, 300); log("D1: no s'ha pogut escriure el catàleg: " + informe.catalegD1.error); }
    }
    log(`D1: catàleg ${toursCataleg.size} retransmissions, ${nous.length} per escriure${informe.catalegD1.escrites != null ? ` (${informe.catalegD1.escrites} escrites)` : ""}`);
  }
  // Salut de Lichess (crides, 429 i esperes per tipus; cursor de la cerca): la llegirà el Worker (m:li:salut)
  if (MODE === "escriu") {
    const salut = { ts: TS, bona: !NOMES && nitBona(informe), minuts: Math.round((Date.now() - t0) / 6e3) / 10, lichess: li.salut(), cerca: informe.comunitat && informe.comunitat.cerca, cataleg: informe.comunitat && informe.comunitat.cataleg };
    try { await db.escriu([{ k: "m:li:salut", v: TS, d: empaqueta(salut) }]); } catch (e) { log("D1: no s'ha pogut escriure la salut: " + e.message); }
  }
  // Registre de lectures (quadre de control)
  if (MODE === "escriu") {
    const c = informe.c2 || {}, no = c.tallat ? Math.max(0, (c.noves || 0) - (c.pendents || 0)) : c.noves || 0, cat = (informe.comunitat && informe.comunitat.cataleg) || {};
    const err = c.error || c.errorEscriu ? "No s'han pogut desar les partides noves." : (informe.mesEnCurs && informe.mesEnCurs.error) ? "No s'ha pogut llegir el mes en curs." : "";
    await desaRegistre({ db, ts: TS, log, fila: { t: "nit", s: Math.round((Date.now() - t0) / 1000), pa: informe.partides, no, ca: c.canviades || 0, es: c.esborrades || 0, pe: c.pendents || 0, ju: c.jugadors || 0,
      cat: cat.tornejos || 0, catn: cat.nous || 0, ...(Number.isFinite(c.estatD1) ? { tot: c.estatD1 + no - (c.esborrades || 0) } : {}), li: resumLichess(li.salut()), ...(err ? { err } : {}) } });
  }
  informe.d1 = db.stats;
} else log("sense accés a la base: no es compara amb D1");

informe.lichess = li.salut();
informe.minuts = Math.round((Date.now() - t0) / 6e3) / 10;
informe.detalls = detalls;
fs.mkdirSync("informe", { recursive: true });
fs.writeFileSync("informe/lichess.json", JSON.stringify(informe, null, 1));   // local (al repo públic no es puja com a artefacte)
// Informe sencer a la D1 (també en mode prova: és només un diagnòstic, no toca les partides ni el catàleg)
if (db) {
  try { await db.escriu([{ k: "m:li:informe", v: TS, d: empaqueta(informe) }]); log("D1: informe detallat desat (m:li:informe)"); }
  catch (e) { log("D1: no s'ha pogut desar l'informe: " + String(e.message || e).slice(0, 200)); }
}
// Al registre públic, només xifres
console.log("RESUM " + JSON.stringify(resumPublic(informe)));
log("fet");

// Les parts de l'informe que poden anar al registre públic, passades per nomesXifres (cap text: ni noms de jugadors ni de
// tornejos ni identificadors). Els camps amb noms com a claus (perCreador, etiquetes, modalitats) es treuen abans.
function resumPublic(inf) {
  const sense = (o, ...k) => o && Object.fromEntries(Object.entries(o).filter(([x]) => !k.includes(x)));
  return nomesXifres({
    partides: inf.partides, guardades: inf.guardades, jugadors: inf.jugadors, rondes: inf.rondes, rondesEspanyoles: inf.rondesEspanyoles,
    habitualsNoEsp: inf.habitualsNoEsp, mbArxius: inf.mbArxius, mbFiles: inf.mbFiles, minuts: inf.minuts, llavors: inf.llavors,
    perNom: inf.perNom, perNomElo: inf.perNomElo, perFide: inf.perFide, deComunitat: inf.deComunitat, senseJugades: inf.senseJugades, repetides: inf.repetides,
    passada1b: sense(inf.passada1b, "candidatsTop"), fide: sense(inf.fide, "mostra"), comunitat: sense(inf.comunitat, "perCreador"),
    forats: inf.forats && sense(inf.forats, "fallats"), mesEnCurs: inf.mesEnCurs, catalegComplet: inf.catalegComplet, catalegD1: inf.catalegD1,
    c2: inf.c2, club: inf.club, cobertura: inf.cobertura ? { ...inf.cobertura, detall: undefined } : undefined, aEscriure: inf.aEscriure, aEsborrar: inf.aEsborrar, escrites: inf.escrites, d1: inf.d1, lichess: inf.lichess,
    token: inf.tokenLichess && { token: !!inf.tokenLichess.token, rebutjat: !!inf.tokenLichess.rebutjat },
  }) || {};
}
