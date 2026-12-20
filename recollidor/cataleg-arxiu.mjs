// Recol·lector · CATÀLEG COMPLET de retransmissions (fase B del pla «Lichess sense penjades», 19 des. 2026).
// El 19 des. el catàleg (taula «bc») només tenia 139 de les 339 retransmissions que el club ja fa servir: les oficials
// sortien de /api/broadcast i /top, que només arriben uns mesos enrere. Aquí s'hi afegeixen:
//  1. LLAVORS DEL CLUB (m:li:llavors a la D1, «cataleg»): retransmissions que l'eina ja ha decidit (decisions desades al pont).
//  2. OFICIALS DELS ARXIUS MENSUALS (2020–…) on juga algú del cens: l'arxiu porta el nom del torneig i la ronda
//     (BroadcastURL), però no l'identificador del torneig. Es demana UNA ronda (/api/broadcast/-/-/<ronda>: id, nom, dates
//     i grup del torneig) i les altres rondes del mateix nom i dates queden resoltes amb ella. Abans de preguntar, es mira
//     si el catàleg ja té un torneig amb el mateix nom i dates (sovint una altra secció del mateix grup, que entra al
//     catàleg en resoldre'n una): llavors no cal cap crida. (Prova del 19 des.: 7.066 tornejos del cens als arxius.)
//  3. FITXA COMPLETA (rondes i seccions del grup) de cada retransmissió del catàleg: així l'eina tampoc no l'ha de
//     demanar a Lichess.
// Tot amb el token (tipus «fitxa» del client: comptador del compte, no el de la cerca per IP), amb un pressupost de
// crides per execució i amb l'estat desat al disc: l'execució següent continua on s'havia quedat.
import fs from "node:fs";
import { resumTour, fusionaTour, paraulesNom } from "./comunitat-lib.mjs";

export const PRESSUPOST = 1500;         // crides per execució (~1 s cadascuna: ~25 min)
export const PRESSUPOST_FITXES = 300;   // d'aquestes, com a molt tantes per completar fitxes (rondes) de la resta del catàleg
export const INTENTS_MAX = 3;           // una ronda que falla (no 404) es deixa estar al cap de 3 execucions
export const DIES_RECENT = 21;          // fitxes de tornejos recents: es tornen a demanar (s'hi afegeixen rondes)
const ID = /^[A-Za-z0-9]{8}$/;
const copia = x => JSON.parse(JSON.stringify(x));   // no retenir els blocs de 64 kB del fitxer (14 des.)
const nomGrup = g => typeof g === "string" ? g : (g && g.name) || "";

// Tornejos de l'arxiu: nom (BroadcastName) → rondes i dates. Només les partides on juga algú del cens (segona passada).
export function nouAplegaTornejos() {
  const per = new Map();
  return {
    afegeix(nom, ronda, dia) {
      if (!nom || !ID.test(ronda || "")) return;
      let t = per.get(nom);
      if (!t) per.set(copia(nom), t = { nom: copia(nom), rondes: new Map(), d: "", dl: "", n: 0 });
      if (!t.rondes.has(ronda)) t.rondes.set(copia(ronda), /^\d{4}-\d{2}-\d{2}$/.test(dia || "") ? copia(dia) : "");
      t.n++;
      if (/^\d{4}-\d{2}-\d{2}$/.test(dia || "")) { if (!t.d || dia < t.d) t.d = copia(dia); if (!t.dl || dia > t.dl) t.dl = copia(dia); }
    },
    llista() { return [...per.values()]; },
    get mida() { return per.size; }
  };
}

// Fitxa de Lichess (/api/broadcast/<id>) → entrada del catàleg; també les altres seccions del grup (només id i nom:
// les seves dates i rondes arribaran quan se'n demani la fitxa)
function afegeixFitxa(tours, j, st, ambRondes = true) {
  if (!j || !j.tour || !ID.test(j.tour.id || "")) return null;
  const g = j.group && Array.isArray(j.group.tours) ? j.group.tours.filter(t => t && ID.test(t.id || "")) : [];
  const id = j.tour.id, vell = tours.get(id);
  if (!vell) st.nous++;
  const nou = resumTour(j.tour, false, { grup: nomGrup(j.group), rondes: Array.isArray(j.rounds) ? j.rounds : null, grupTours: g });
  if (ambRondes && !nou.r) nou.r = [];   // fitxa demanada: sense rondes = no en té (no s'ha de tornar a demanar)
  const t = fusionaTour(vell, nou);
  if (nou.d) delete t.dp;   // dates de veritat (no les provisionals del grup)
  tours.set(id, t);
  for (const s of g) {
    if (s.id === id) continue;
    const sv = tours.get(s.id);
    if (!sv) {
      st.nous++; st.seccions++;
      // dates del pare, provisionals (les seccions d'un mateix grup es juguen alhora); la fitxa les corregirà
      tours.set(s.id, { nom: String(s.name || "").slice(0, 200), owner: t.owner || "", tier: t.tier || 0, esp: !!t.esp, d: t.d || "", dl: t.dl || "", dp: 1, g: t.g || "", gt: [id, ...(t.gt || []).filter(x => x !== s.id)] });
    } else if (!sv.gt) sv.gt = [id, ...(t.gt || []).filter(x => x !== s.id)];
  }
  return t;
}

// Completa el catàleg (el Map de tours de comunitat.mjs, que es modifica) i desa l'estat a <DIR>/cataleg-arxiu.json
export async function completaCataleg({ DIR, tours, tornejos = [], llavors = [], li, log = console.log, pressupost = PRESSUPOST,
  pressupostFitxes = PRESSUPOST_FITXES, ara = Date.now() }) {
  fs.mkdirSync(DIR, { recursive: true });
  const fitxer = `${DIR}/cataleg-arxiu.json`;
  let est = { rt: {}, intents: {}, fitxes: {} };
  try { est = Object.assign(est, JSON.parse(fs.readFileSync(fitxer, "utf8"))); } catch {}
  const st = { crides: 0, llavors: 0, rondesResoltes: 0, tornejosArxiu: tornejos.length, tornejosResolts: 0, perNom: 0, fitxes: 0, nous: 0, seccions: 0,
    fallades: 0, inexistents: 0, tallat: "" };
  const desa = () => fs.writeFileSync(fitxer, JSON.stringify(est));
  // rondes ja conegudes pel catàleg
  const coneix = (id, t) => { for (const r of (t && t.r) || []) if (r && r[0]) est.rt[r[0]] = id; };
  for (const [id, t] of tours) coneix(id, t);
  // tornejos del catàleg per nom (per resoldre rondes de l'arxiu sense preguntar a Lichess)
  const perNom = new Map();
  // (a les seccions d'un grup, Lichess dona noms curts, «Abierto»; a l'arxiu, el nom sencer «Grup | Secció»: es compara
  // amb el grup al davant, com la columna «q» del catàleg)
  const nomComplet = t => { const n = paraulesNom(t.nom), g = paraulesNom(t.g); return g && !n.includes(g) ? g + " " + n : n; };
  const indexa = (id, t) => { const k = nomComplet(t); if (!k) return; let l = perNom.get(k); if (!l) perNom.set(k, l = new Set()); l.add(id); };
  for (const [id, t] of tours) indexa(id, t);
  const queda = (max = pressupost) => st.crides < max && !st.tallat;
  const crida = async url => {
    st.crides++;
    const j = await li.json(url);
    if (j && j._429) { st.tallat = j.esgotat ? "pressupost del client" : "429"; return undefined; }
    return j;
  };
  const posa = (j, ambRondes) => {
    const t = afegeixFitxa(tours, j, st, ambRondes);
    if (t) {
      indexa(j.tour.id, t);
      for (const s of t.gt || []) if (tours.get(s)) indexa(s, tours.get(s));
      if (ambRondes) { coneix(j.tour.id, t); est.fitxes[j.tour.id] = ara; st.fitxes++; }
    }
    return t;
  };
  const fitxa = async id => {
    const j = await crida(`https://lichess.org/api/broadcast/${id}`);
    if (j === null) { st.inexistents++; est.fitxes[id] = -1; return null; }
    if (!j) { st.fallades++; return undefined; }
    return posa(j, true);
  };
  // una ronda de l'arxiu (amb la seva data) cau dins les dates d'un torneig del catàleg? (±3 dies)
  const dins = (t, dia) => {
    if (!t || !t.d) return false;
    if (!dia) return true;
    const x = Date.parse(dia), a = Date.parse(t.d) - 3 * 864e5, b = Date.parse(t.dl || t.d) + 3 * 864e5;
    return x >= a && x <= b;
  };

  // 1. Llavors del club
  for (const id of llavors) {
    if (!queda()) break;
    if (!ID.test(id) || est.fitxes[id] || (tours.get(id) && tours.get(id).r)) continue;
    if (await fitxa(id)) st.llavors++;
  }
  // 2. Tornejos dels arxius: primer els més recents i amb més partides del cens
  const pendentsDe = t => [...t.rondes.keys()].filter(r => !(r in est.rt) && (est.intents[r] || 0) < INTENTS_MAX);
  const llista = tornejos.slice().sort((a, b) => (b.dl || "").localeCompare(a.dl || "") || b.n - a.n);
  const maxResol = Math.max(0, pressupost - pressupostFitxes);
  for (const t of llista) {
    let pend = pendentsDe(t);
    if (!pend.length) { st.tornejosResolts++; continue; }
    // (a) pel nom i les dates, sense preguntar
    for (const id of perNom.get(paraulesNom(t.nom)) || []) {
      const tc = tours.get(id);
      for (const r of pend) if (dins(tc, t.rondes.get(r))) { est.rt[r] = id; st.perNom++; }
      pend = pendentsDe(t);
      if (!pend.length) break;
    }
    // (b) una ronda a Lichess resol les altres del mateix torneig (mateixes dates)
    while (pend.length && queda(maxResol)) {
      const r = pend[0];
      const j = await crida(`https://lichess.org/api/broadcast/-/-/${r}`);
      if (j === null) { est.rt[r] = ""; st.inexistents++; }
      else if (!j || !j.tour || !ID.test(j.tour.id || "")) { if (!st.tallat) { est.intents[r] = (est.intents[r] || 0) + 1; st.fallades++; } }
      else {
        const id = j.tour.id;
        est.rt[r] = id; st.rondesResoltes++;
        const tc = tours.get(id) && tours.get(id).r ? tours.get(id) : posa({ tour: j.tour, group: j.group }, false);
        for (const x of pendentsDe(t)) if (x !== r && dins(tc, t.rondes.get(x))) est.rt[x] = id;
      }
      pend = pendentsDe(t).filter(x => x !== r);
    }
    if (!pend.length) st.tornejosResolts++;
    if (st.crides % 100 === 0) desa();
    // sense pressupost es continua igualment: el pas (a), pel nom, no fa cap crida
  }
  // 3. Fitxa completa (rondes) de la resta del catàleg: primer les d'Espanya i les més noves
  const cal = ([id, t]) => {
    const f = est.fitxes[id];
    if (f === -1) return false;
    if (!f) return !t.r || !t.d || !!t.dp;
    const fi = Date.parse(t.dl || t.d || "") || 0;
    return f - fi < DIES_RECENT * 864e5 && ara - f > 2 * 864e5;   // recent quan es va demanar: potser hi ha rondes noves
  };
  const resta = [...tours].filter(cal).sort((a, b) => (b[1].esp ? 1 : 0) - (a[1].esp ? 1 : 0) || (b[1].dl || "9").localeCompare(a[1].dl || "9"));
  st.fitxesPendentsAbans = resta.length;
  for (const [id] of resta) { if (!queda()) break; await fitxa(id); }
  st.fitxesPendents = [...tours].filter(cal).length;
  st.tornejosPendents = llista.filter(t => pendentsDe(t).length).length;
  desa();
  log(`catàleg complet: ${st.crides} crides · llavors ${st.llavors} · arxiu ${st.tornejosArxiu} tornejos del cens (${st.tornejosPendents} per resoldre; ${st.perNom} rondes pel nom, ${st.rondesResoltes} preguntant) · ${st.fitxes} fitxes (${st.fitxesPendents} pendents) · ${st.nous} retransmissions noves (${st.seccions} seccions de grup) · ${tours.size} al catàleg${st.tallat ? " · aturat: " + st.tallat : ""}`);
  return st;
}

// Desa el catàleg ampliat al mateix fitxer que comunitat.mjs (la propera execució el torna a llegir d'allà)
export function desaTours(DIR, tours) {
  const fitxer = `${DIR}/cataleg.json`;
  let cat = {};
  try { cat = JSON.parse(fs.readFileSync(fitxer, "utf8")); } catch {}
  cat.tours = Object.fromEntries(tours);
  fs.writeFileSync(fitxer, JSON.stringify(cat));
}
