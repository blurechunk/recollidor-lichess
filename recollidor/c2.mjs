// Fase C2: escriptura de les taules pt/jp/jv a la D1 (vegeu c2-lib.mjs). La fa la nit (lichess.mjs):
//   1. llegeixEstatC2: què hi ha ara a la D1 (id → «s|w|b»), per pàgines. L'estat és a la D1 i no a la memòria de GitHub:
//      si la memòria es perd, no passa res.
//   2. nouRegistreC2: durant la segona passada, cada partida (de TOTES les rondes, no només les del cens) es compara amb
//      l'estat; les noves o canviades van a un arxiu local (una línia JSON per partida), per no tenir-les a la memòria.
//   3. escriuC2: envia l'arxiu a la D1 en crides de ~90 kB amb un límit de temps (la càrrega inicial, ~1,34 M de partides,
//      es reparteix en unes quantes execucions: el que no s'ha escrit surt com a nou la vegada següent). Després esborra
//      les partides que ja no surten a cap font (només si l'execució ho ha llegit tot i no són massa) i posa al dia jv.
import fs from "node:fs";
import readline from "node:readline";
import { TAULES_C2, C2_V_DESPL, idPartida, signatura, estatDe, canviC2, crides, cridesEsborra, cridesVersions, cridesFonts, esborratsPermesos } from "./c2-lib.mjs";
import { COLUMNES_FONT, FONT_OFICIAL, nouRegistreFonts, teAltresFonts, escriuFonts } from "./fonts-lib.mjs";

export async function preparaC2(db) { for (const sql of TAULES_C2) await db.query(sql); await posaColumnes(db); }
const senseColumna = e => /no such column|has no column/i.test(String(e.message || e));
// Etiquetes de font (22 des.): les taules creades abans no tenen les columnes f i a. Afegir-les no toca cap fila.
export async function posaColumnes(db) {
  try { await db.query("SELECT f, a FROM pt LIMIT 1"); return false; } catch (e) { if (!senseColumna(e)) throw e; }
  for (const sql of COLUMNES_FONT) { try { await db.query(sql); } catch (e) { if (!/duplicate column/i.test(String(e.message || e))) throw e; } }
  return true;
}
// Les crides de la C2 porten diverses sentències separades per «;» (API REST de D1): es comprova abans d'escriure res
export async function provaMulti(db) {
  try { await db.query("SELECT 1 AS a;\nSELECT 2 AS b"); return true; } catch (e) { return false; }
}

// estatF (opcional): s'hi posen les etiquetes de font de les partides que en tenen (id → text)
export async function llegeixEstatC2(db, { pagina = 25000, log = () => {}, estatF = null } = {}) {
  const estat = new Map();
  let darrer = "", cols = "id, s, w, b, f";
  try { await db.query("SELECT f FROM pt LIMIT 1"); } catch (e) { if (!senseColumna(e)) throw e; cols = "id, s, w, b"; }
  for (;;) {
    const r = await db.query("SELECT " + cols + " FROM pt WHERE id > ? ORDER BY id LIMIT ?", [darrer, pagina]);
    const f = r.results || [];
    for (const x of f) { estat.set(x.id, estatDe(x.s, x.w, x.b)); if (estatF && x.f) estatF.set(x.id, x.f); }
    if (f.length < pagina) break;
    darrer = f[f.length - 1].id;
    if (estat.size % 250000 < pagina) log(`  C2: ${estat.size} partides llegides de la D1…`);
  }
  return estat;
}

export function nouRegistreC2({ estat, fitxer, estatF = new Map() }) {
  fs.writeFileSync(fitxer, "");
  const vistes = new Set(), fonts = nouRegistreFonts();
  const st = { llegides: 0, repetides: 0, iguals: 0, noves: 0, canviades: 0 };
  let buf = [];
  const buida = () => { if (buf.length) { fs.appendFileSync(fitxer, buf.join("\n") + "\n"); buf = []; } };
  return {
    st,
    fonts: fonts.st,
    canvisFonts: [],
    afegeix(g, font = FONT_OFICIAL) {
      st.llegides++;
      const id = idPartida(g);
      if (vistes.has(id)) { st.repetides++; fonts.afegeix(id, font, g[12], false); return; }
      vistes.add(id); fonts.afegeix(id, font, g[12], true);
      const s = signatura(g), e = estat.get(id);
      const c = canviC2(g, s, e);
      if (e !== undefined) estat.delete(id);   // el que quedi a l'estat al final ja no surt a cap font
      if (!c) { st.iguals++; return; }
      if (c.nova) st.noves++; else st.canviades++;
      buf.push(JSON.stringify({ id, s, g, treu: c.treu, posa: c.posa }));
      if (buf.length >= 2000) buida();
    },
    // Partides de la D1 que aquesta execució no ha vist: [{id, w, b}] (les que també són en una altra font, no: es queden)
    tanca() { buida(); this.canvisFonts = fonts.canvis(vistes, estatF); vistes.clear(); return [...estat].filter(([id]) => !estatF.has(id) || !teAltresFonts(estatF.get(id))).map(([id, x]) => { const [, w, b] = x.split("|"); return { id, w, b }; }); },
  };
}

export async function escriuC2({ db, fitxer, ts, temps = 75 * 60e3, log = () => {}, esborrar = [], canvisFonts = [], complet = false, total = 0, lot = 150, permesos = esborratsPermesos(total) }) {
  const t0 = Date.now();
  const st = { escrites: 0, pendents: 0, crides: 0, esborrades: 0, esborratsAjornats: 0, jugadors: 0, etiquetes: 0, tallat: false };
  const tocats = new Set();
  const envia = async entrades => {
    for (const c of crides(entrades, ts)) { await db.query(c.sql); st.crides++; st.escrites += c.n; }
    for (const e of entrades) for (const j of [...e.posa, ...e.treu]) tocats.add(j);
  };
  if (fs.existsSync(fitxer)) {
    const rl = readline.createInterface({ input: fs.createReadStream(fitxer), crlfDelay: Infinity });
    let entrades = [];
    for await (const l of rl) {
      if (!l) continue;
      if (st.tallat || Date.now() - t0 > temps) { st.tallat = true; st.pendents++; continue; }
      entrades.push(JSON.parse(l));
      if (entrades.length >= lot) { await envia(entrades); entrades = []; if (st.escrites % 50000 < lot) log(`  C2: ${st.escrites} partides escrites (${Math.round((Date.now() - t0) / 60e3)} min)`); }
    }
    if (entrades.length) { if (st.tallat) st.pendents += entrades.length; else await envia(entrades); }
  }
  // Esborrar: només si l'execució ha llegit totes les fonts, ha escrit tot el que tocava i no són massa
  if (esborrar.length) {
    if (complet && !st.tallat && esborrar.length <= permesos) {
      for (const c of cridesEsborra(esborrar)) { await db.query(c.sql); st.crides++; st.esborrades += c.n; }
      for (const x of esborrar) for (const j of [x.w, x.b]) if (j) tocats.add(j);
    } else st.esborratsAjornats = esborrar.length;
  }
  for (const c of cridesVersions(tocats, ts + C2_V_DESPL)) { await db.query(c.sql); st.crides++; }
  st.jugadors = tocats.size;
  // Etiquetes de font, al final (les files ja hi són). Només si s'ha llegit tot: amb una font de menys, semblaria que les
  // partides ja no hi són. No canvien la versió dels jugadors: l'eina no ha de tornar a baixar res.
  if (complet && !st.tallat) for (const c of cridesFonts(canvisFonts)) { await db.query(c.sql); st.crides++; st.etiquetes += c.n; }
  st.segons = Math.round((Date.now() - t0) / 1000);
  return st;
}

// Batec: les partides de les rondes noves, directament (upsert; sense estat). Si les taules no hi són encara, no fa res.
// fontDe (opcional): partida → codi de la font (per defecte, les oficials)
export async function escriuC2Batec({ db, partides, ts, fontDe = () => FONT_OFICIAL }) {
  const vistes = new Set(), entrades = [];
  for (const g of partides) {
    const id = idPartida(g);
    if (vistes.has(id)) continue;
    vistes.add(id);
    const j = [g[2], g[3]].filter(f => /^\d+$/.test(String(f || ""))).map(String);
    entrades.push({ id, s: signatura(g), g, f: escriuFonts([[fontDe(g) || FONT_OFICIAL]]), treu: [], posa: [...new Set(j)] });
  }
  const st = { partides: entrades.length, crides: 0, jugadors: 0, noves: 0, idsNoves: new Set() };
  if (!entrades.length) return st;
  try { await db.query("SELECT 1 FROM jv LIMIT 1"); }
  catch (e) { if (/no such table/i.test(String(e.message || e))) return { ...st, senseTaules: true }; throw e; }
  await posaColumnes(db);
  // Quines són noves de debò (per al registre de lectures): es mira abans d'escriure-les
  const jaHi = new Set();
  for (let i = 0; i < entrades.length; i += 90) {
    const tros = entrades.slice(i, i + 90).map(e => e.id);
    for (const x of (await db.query("SELECT id FROM pt WHERE id IN (" + tros.map(() => "?").join(",") + ")", tros)).results || []) jaHi.add(x.id);
  }
  for (const e of entrades) if (!jaHi.has(e.id)) st.idsNoves.add(e.id);
  st.noves = st.idsNoves.size;
  const tocats = new Set();
  for (let i = 0; i < entrades.length; i += 150) {
    const tros = entrades.slice(i, i + 150);
    for (const c of crides(tros, ts, { nomesNoves: true })) { await db.query(c.sql); st.crides++; }
    for (const e of tros) for (const j of e.posa) tocats.add(j);
  }
  for (const c of cridesVersions(tocats, ts + C2_V_DESPL)) { await db.query(c.sql); st.crides++; }
  st.jugadors = tocats.size;
  return st;
}
