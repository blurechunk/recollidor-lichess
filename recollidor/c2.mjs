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
import { TAULES_C2, C2_V_DESPL, idPartida, signatura, estatDe, canviC2, crides, cridesEsborra, cridesVersions, esborratsPermesos } from "./c2-lib.mjs";

export async function preparaC2(db) { for (const sql of TAULES_C2) await db.query(sql); }
// Les crides de la C2 porten diverses sentències separades per «;» (API REST de D1): es comprova abans d'escriure res
export async function provaMulti(db) {
  try { await db.query("SELECT 1 AS a;\nSELECT 2 AS b"); return true; } catch (e) { return false; }
}

export async function llegeixEstatC2(db, { pagina = 25000, log = () => {} } = {}) {
  const estat = new Map();
  let darrer = "";
  for (;;) {
    const r = await db.query("SELECT id, s, w, b FROM pt WHERE id > ? ORDER BY id LIMIT ?", [darrer, pagina]);
    const f = r.results || [];
    for (const x of f) estat.set(x.id, estatDe(x.s, x.w, x.b));
    if (f.length < pagina) break;
    darrer = f[f.length - 1].id;
    if (estat.size % 250000 < pagina) log(`  C2: ${estat.size} partides llegides de la D1…`);
  }
  return estat;
}

export function nouRegistreC2({ estat, fitxer }) {
  fs.writeFileSync(fitxer, "");
  const vistes = new Set();
  const st = { llegides: 0, repetides: 0, iguals: 0, noves: 0, canviades: 0 };
  let buf = [];
  const buida = () => { if (buf.length) { fs.appendFileSync(fitxer, buf.join("\n") + "\n"); buf = []; } };
  return {
    st,
    afegeix(g) {
      st.llegides++;
      const id = idPartida(g);
      if (vistes.has(id)) { st.repetides++; return; }
      vistes.add(id);
      const s = signatura(g), e = estat.get(id);
      const c = canviC2(g, s, e);
      if (e !== undefined) estat.delete(id);   // el que quedi a l'estat al final ja no surt a cap font
      if (!c) { st.iguals++; return; }
      if (c.nova) st.noves++; else st.canviades++;
      buf.push(JSON.stringify({ id, s, g, treu: c.treu, posa: c.posa }));
      if (buf.length >= 2000) buida();
    },
    // Partides de la D1 que aquesta execució no ha vist: [{id, w, b}]
    tanca() { buida(); vistes.clear(); return [...estat].map(([id, x]) => { const [, w, b] = x.split("|"); return { id, w, b }; }); },
  };
}

export async function escriuC2({ db, fitxer, ts, temps = 75 * 60e3, log = () => {}, esborrar = [], complet = false, total = 0, lot = 150, permesos = esborratsPermesos(total) }) {
  const t0 = Date.now();
  const st = { escrites: 0, pendents: 0, crides: 0, esborrades: 0, esborratsAjornats: 0, jugadors: 0, tallat: false };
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
  st.segons = Math.round((Date.now() - t0) / 1000);
  return st;
}

// Batec: les partides de les rondes noves, directament (upsert; sense estat). Si les taules no hi són encara, no fa res.
export async function escriuC2Batec({ db, partides, ts }) {
  const vistes = new Set(), entrades = [];
  for (const g of partides) {
    const id = idPartida(g);
    if (vistes.has(id)) continue;
    vistes.add(id);
    const j = [g[2], g[3]].filter(f => /^\d+$/.test(String(f || ""))).map(String);
    entrades.push({ id, s: signatura(g), g, treu: [], posa: [...new Set(j)] });
  }
  const st = { partides: entrades.length, crides: 0, jugadors: 0 };
  if (!entrades.length) return st;
  try { await db.query("SELECT 1 FROM jv LIMIT 1"); }
  catch (e) { if (/no such table/i.test(String(e.message || e))) return { ...st, senseTaules: true }; throw e; }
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
