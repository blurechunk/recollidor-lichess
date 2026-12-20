// Recol·lector · arxius mensuals de retransmissions oficials de Lichess (database.lichess.org, CC BY-SA 4.0).
// Funcions sense xarxa (les fan servir lichess.mjs i proves/prova-recollidor.mjs).
import { netejaJugades, fideDe, empaqueta, empremta } from "./comu.mjs";

export const LI_BASE = "li";                // identificador de «base» dins la fila (posició 11 de la partida compacta)
export const LI_MAX_FILA = 1800000;         // com a molt ~1,8 MB per fila (el Worker no n'accepta més de 1,9)

// Data de la partida. Si no en porta (15 des.: l'arxiu de l'agost del 2025 de Lichess no té Date ni UTCDate a cap
// partida), h._dataRonda (la d'una altra partida de la mateixa ronda) o h._dataMes («2025.08.??», el mes de l'arxiu).
export function data(h) {
  const d = String(h.Date && !/\?/.test(h.Date) ? h.Date : h.UTCDate || h.Date || "").replace(/-/g, ".");
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(d)) return d;
  if (h._dataRonda) return h._dataRonda;
  if (/^\d{4}\.\d{2}/.test(d) && !/^\d{4}\.\?/.test(d)) return d.slice(0, 7) + ".??";
  if (h._dataMes && (!/^\d{4}/.test(d) || d.slice(0, 4) === h._dataMes.slice(0, 4))) return h._dataMes;
  return /^\d{4}/.test(d) ? d.slice(0, 4) + ".??.??" : "";
}
// Data completa d'una partida (o "" si no en porta): per omplir les que no en tenen amb la de la seva ronda
export function dataCompleta(h) {
  const d = String(h.Date && !/\?/.test(h.Date) ? h.Date : h.UTCDate || "").replace(/-/g, ".");
  return /^\d{4}\.\d{2}\.\d{2}$/.test(d) ? d : "";
}
// Identificador de la ronda de Lichess (8 lletres) de BroadcastURL o GameURL
export function rondaDe(h) {
  const m = String(h.GameURL || "").match(/\/([A-Za-z0-9]{8})\/([A-Za-z0-9]{8})$/);
  if (m) return m[1];
  const b = String(h.BroadcastURL || "").match(/\/([A-Za-z0-9]{8})$/);
  return b ? b[1] : "";
}
// «ronda/partida» per poder fer l'enllaç (https://lichess.org/broadcast/-/-/<ronda>/<partida>)
export function refDe(h) {
  const m = String(h.GameURL || "").match(/\/([A-Za-z0-9]{8})\/([A-Za-z0-9]{8})$/);
  return m ? m[1] + "/" + m[2] : "";
}
// Partida compacta en el format de les bases de l'eina (12-bases-pgn.js):
// [blanques, negres, FIDE b, FIDE n, Elo b, Elo n, resultat, data, torneig, ronda, jugades, base, referència]
// Sense jugades (només el resultat) → null: l'eina no les mostra.
// Tampoc les d'escacs 960 ni les que comencen en una posició que no és la inicial (FEN/SetUp).
export function partidaCompacta(h, mv) {
  if (h.Variant && !/^standard$/i.test(h.Variant)) return null;
  if (h.FEN || h.SetUp === "1") return null;
  const jug = netejaJugades(mv);
  if (!jug) return null;
  const elo = x => { const n = parseInt(x, 10); return n > 0 ? n : 0; };
  // còpia (JSON): els textos llegits són trossos de blocs de 64 kB del fitxer, i guardar-ne un reté tot el bloc
  // (el 14 des., ~20 kB de memòria per partida: el recol·lector es quedava sense memòria)
  const ev = h.BroadcastName || h.Event || "", md = modalitat(ev);
  const g = [h.White || "?", h.Black || "?", fideDe(h.WhiteFideId), fideDe(h.BlackFideId), elo(h.WhiteElo), elo(h.BlackElo),
    h.Result || "*", data(h), ev, String(h.Round || ""), jug, LI_BASE, refDe(h)];
  if (md) g.push(md);   // posició 13: "l" en línia, "h" híbrida (només si ho és; les presencials no porten res)
  return JSON.parse(JSON.stringify(g));
}

// --- Partides en línia i híbrides (decisió del 15 des.) ---
// Es decideix per torneig, pel nom: (1) el nom diu «Online», «Internet» o «en línia», o (2) és d'una sèrie que sempre
// es juga per internet (llista de sota) → "l". El nom diu «Hybrid» (o és d'una sèrie híbrida) → "h". La resta, presencial.
// El lloc de joc (Site) NO es fa servir: sovint és buit o enganya (chess24.com, idChess.com, «INT» de tornejos presencials).
// Si un torneig surt mal classificat, s'afegeix o es treu d'aquestes llistes. L'informe del recol·lector apunta els
// tornejos amb el lloc «Chess.com» o «Tornelo» que no hi són, per revisar-los.
export const SERIES_EN_LINIA = [
  "champions chess tour", "meltwater", "chessable masters", "airthings masters", "aimchess", "julius baer generation cup",
  "ftx crypto cup", "crypto cup", "opera euro rapid", "new in chess classic", "goldmoney asian rapid", "skilling open",
  "magnus carlsen invitational", "lindores abbey rapid challenge", "legends of chess", "clutch chess", "oslo esports cup",
  "charity cup", "chess.com rapid chess championship", "chess.com open", "chess.com classic", "chess.com global championship",
  "speed chess championship", "titled tuesday", "titled arena", "chesskid cup", "pro chess league", "bullet chess championship",
];
export const SERIES_HIBRIDES = ["esports world cup"];
export function modalitat(nomTorneig) {
  const n = String(nomTorneig || "").toLowerCase();
  if (/hybrid|h[ií]brid/.test(n) || SERIES_HIBRIDES.some(x => n.includes(x))) return "h";
  if (/\bonline\b|on-line|internet|en l[ií]nea\b|en l[ií]nia\b/.test(n) || SERIES_EN_LINIA.some(x => n.includes(x))) return "l";
  return "";
}
// Lloc de joc que fa pensar en internet (només per apuntar tornejos a revisar, no per decidir)
export const LLOC_INTERNET = /^(https?:\/\/)?(www\.)?chess\.com\/?$|tornelo/i;   // «lichess.org» no: el 15 des. només sortien tornejos presencials
// Mateixa partida (una retransmissió repetida en dues seccions o grups): jugadors, data i primeres jugades
export function clauDup(g) {
  return [g[2] || g[0], g[3] || g[1], g[7], g[10].split(" ").slice(0, 24).join(" ")].join("|");
}

// Població: jugadors ESP i els que juguen habitualment a Espanya (rondes amb una part prou gran de jugadors ESP)
export function nouComptePoblacio() {
  const rondes = new Map();   // ronda → {n: aparicions amb FIDE, esp, ids: Map(fide → partides)}
  return {
    rondes,
    afegeix(ronda, wf, bf, ESP) {
      if (!ronda) return;
      let r = rondes.get(ronda);
      if (!r) rondes.set(ronda, r = { n: 0, esp: 0, ids: new Map() });
      for (const f of [wf, bf]) {
        if (!f) continue;
        r.n++; if (ESP.has(f)) r.esp++;
        else r.ids.set(f, (r.ids.get(f) || 0) + 1);
      }
    },
    // quota: part mínima d'aparicions ESP a la ronda; min: aparicions mínimes; partides: partides mínimes d'un estranger
    tria(ESP, { quota = 0.25, min = 6, partides = 5 } = {}) {
      const compte = new Map();
      let espanyoles = 0;
      for (const r of rondes.values()) {
        if (r.n < min || r.esp / r.n < quota) continue;
        espanyoles++;
        for (const [f, c] of r.ids) compte.set(f, (compte.get(f) || 0) + c);
      }
      const habituals = new Set([...compte].filter(([, c]) => c >= partides).map(([f]) => f));
      return { habituals, espanyoles, poblacio: { has: f => ESP.has(f) || habituals.has(f) } };
    },
  };
}

// Files de l'índex: una per jugador de la població, «f<FIDE>:li» = {b:{li: ts}, g:[partides]} (com les bases).
// Si una fila passaria de LI_MAX_FILA, es queden les més recents.
export function construeixFiles(perJugador, ts) {
  const files = [], retallades = [];
  for (const [f, llista] of perJugador) {
    let g = llista.slice().sort((a, b) => String(a[7]).localeCompare(String(b[7])));
    let o = { b: { [LI_BASE]: ts }, g }, d = empaqueta(o);
    while (d.length > LI_MAX_FILA && g.length > 50) {
      g = g.slice(Math.ceil(g.length * 0.1));
      o = { b: { [LI_BASE]: ts }, g }; d = empaqueta(o);
    }
    if (g.length < llista.length) retallades.push([f, llista.length, g.length]);
    files.push({ k: "f" + f + ":li", f, n: g.length, d, h: empremta(JSON.stringify(g)) });
  }
  return { files, retallades };
}
// Què cal escriure i esborrar respecte de l'estat anterior ({fide: empremta}); «nomes» limita les claus
export function canvis(files, abans, nomes) {
  const dins = f => !nomes || nomes.has(f);
  const escriure = files.filter(x => dins(x.f) && abans[x.f] !== x.h);
  const ara = new Set(files.map(x => x.f));
  const esborrar = Object.keys(abans).filter(f => dins(f) && !ara.has(f));
  return { escriure, esborrar };
}

// --- Assignació per nom (partides retransmeses sense número FIDE: p. ex. campionats d'Espanya d'edats) ---
// 16 des.
// Títols davant del nom (algunes retransmissions: «FM Tabuenca Mendataurigoitia, Danie», «GM Rohith Krishna S»)
const TITOL = /^(?:GM|IM|FM|CM|NM|WGM|WIM|WFM|WCM|AGM|AIM|AFM|ACM)\s+/;
export function treuTitol(n) { return String(n || "").trim().replace(TITOL, ""); }
const trossos = n => treuTitol(n).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9ñç]+/g, " ").trim().split(" ");
const paraulaBona = x => x.length >= 2 && !/^\d+$/.test(x);
// Nom normalitzat: sense títol, accents ni signes, paraules de 2 o més lletres, en ordre alfabètic («Puig Roca, Anna» =
// «Anna Puig Roca»). Cal que en quedin 2 o més (un sol cognom o inicials no basten).
export function nomNorm(n) {
  const w = trossos(n).filter(paraulaBona);
  return w.length >= 2 ? w.sort().join(" ") : "";
}
// Noms tallats: Chess-results i les retransmissions de la FEDA els tallen a 32 caràcters («Martinez Rodriguez, Francisco Sa»,
// «Lopez de Turiso Sanchez, Jose An»). Si el nom (sense títol) en fa 31 o més, la darrera paraula pot ser només el
// començament: {base: clau sense la darrera paraula, pref: el tros, n: paraules de la base}.
export const NOM_TALL = 31;
export function nomTallat(n) {
  if (treuTitol(n).length < NOM_TALL) return null;
  const t = trossos(n), pref = t.pop();
  const w = t.filter(paraulaBona);
  return w.length >= 2 && pref ? { base: w.sort().join(" "), pref, n: w.length } : null;
}
// Una clau sencera (nomNorm) encaixa amb un nom tallat si és la base més una paraula que comença pel tros
export function encaixaTallat(t, clau) {
  const w = String(clau || "").split(" ");
  if (!t || w.length !== t.n + 1) return false;
  return w.some((x, i) => x.startsWith(t.pref) && w.filter((_, j) => j !== i).join(" ") === t.base);
}
// Mes absolut (any*12 + mes-1) d'una data «AAAA.MM.DD» / «AAAA.MM.??»; -1 si no es coneix el mes
export function mesDe(d) { const m = /^(\d{4})[.-](\d{2})/.exec(String(d || "")); return m && m[2] !== "??" && +m[2] >= 1 ? +m[1] * 12 + (+m[2] - 1) : -1; }

// Protecció de l'Elo per data (punt 2, 16 des.). Abans: l'Elo de la partida havia de quedar a ±150 del mínim i el màxim
// de sempre del número, i els joves que han pujat molt (300–500 punts en dos anys) quedaven fora.
// Ara s'accepta si ho acceptava la regla d'abans (no es perd res del que ja s'assignava) o si, amb els Elo del número a
// les partides on surt amb el número (i el mes de cada partida):
//  1. n'hi ha dels 12 mesos del voltant i l'Elo queda a ±150 del mínim i el màxim d'aquells mesos;
//  2. si no, queda a ±(150 + 5 per mes) del més proper en el temps (com a molt ±300);
//  3. el jugador tenia 20 anys o menys (any de naixement de la llista de FIDE, via Lichess) i l'Elo és més baix que el del
//     més proper que és posterior (o més alt que el del més proper anterior): fins a 150 + 40 per mes (com a molt 700).
// Mai si el jugador tenia menys de 5 anys (si se'n sap l'any de naixement).
// Torna true, false o null (null = només hi encaixaria si era jove i no se sap l'any de naixement: cal demanar-lo).
export const ELO = { vei: 12, base: 150, perMes: 5, max: 300, joveMes: 40, joveMax: 700, edatJove: 20, edatMin: 5 };
export function eloQuadra(a, m, e, any) {
  if (!(e > 0)) return true;
  if (any && m >= 0 && Math.floor(m / 12) - any < ELO.edatMin) return false;
  if (!a || !a.length) return true;
  let mn = 1e9, mx = 0;   // regla d'abans: mínim i màxim de sempre
  for (const x of a) { const v = x % 10000; if (v < mn) mn = v; if (v > mx) mx = v; }
  if (e >= mn - ELO.base && e <= mx + ELO.base) return true;
  if (m < 0) return false;
  let vmn = 1e9, vmx = 0, prop = null, gap = 1e9;
  for (const x of a) {
    const xm = Math.floor(x / 10000), v = x % 10000, g = Math.abs(xm - m);
    if (g <= ELO.vei) { if (v < vmn) vmn = v; if (v > vmx) vmx = v; }
    if (g < gap) { gap = g; prop = x; }
  }
  const pe = prop % 10000, pm = Math.floor(prop / 10000);
  if (vmx ? e >= vmn - ELO.base && e <= vmx + ELO.base : Math.abs(e - pe) <= Math.min(ELO.max, ELO.base + ELO.perMes * gap)) return true;
  const capAlJove = (m < pm && e < pe) || (m > pm && e > pe);
  if (!capAlJove || Math.abs(e - pe) > Math.min(ELO.joveMax, ELO.base + ELO.joveMes * gap)) return false;
  if (!any) return null;
  return Math.floor(m / 12) - any <= ELO.edatJove;
}

// Mapa nom → número FIDE, a partir de les partides on el nom surt amb el número (i, per als que no hi surten mai, de la
// llista de FIDE via la cerca de Lichess: afegeixFide). Un nom amb diversos números no s'assigna, llevat que un en
// tingui gairebé totes les aparicions (≥ 10 vegades les altres, que en sumen 5 o menys): són números mal escrits
// (p. ex. un número que en realitat és l'Elo, o amb dues xifres girades).
export function nouMapaNoms() {
  const m = new Map();      // nom normalitzat → Map(número → aparicions)
  const obs = new Map();    // número → [mes*10000 + Elo]
  const anys = new Map();   // número → any de naixement
  let ordenat = false, tall = null;
  const senseAny = new Map();   // número → costats per als quals la decisió depèn de l'any de naixement (cal demanar-lo)
  const tria = c => {
    if (!c) return "";
    if (c.size === 1) return c.keys().next().value;
    let top = "", tn = 0, resta = 0;
    for (const [f, n] of c) { if (n > tn) { resta += tn; top = f; tn = n; } else resta += n; }
    return resta <= 5 && tn >= 10 * resta ? top : null;
  };
  // número d'un nom: per la clau sencera o, si és tallat, per les claus que hi encaixen (totes del mateix número)
  function numero(nom) {
    const k = nomNorm(nom);
    if (k && m.has(k)) { const f = tria(m.get(k)); if (f !== "") return f; }
    const t = nomTallat(nom);
    if (!t) return k && m.has(k) ? null : "";
    if (!tall) {   // índex: clau sense una paraula → claus senceres (es fa un sol cop, quan cal)
      tall = new Map();
      for (const kk of m.keys()) { const w = kk.split(" "); if (w.length < 3) continue; w.forEach((_, i) => { const b = w.filter((__, j) => j !== i).join(" "); let l = tall.get(b); if (!l) tall.set(b, l = []); l.push(kk); }); }
    }
    const ks = (tall.get(t.base) || []).filter(kk => encaixaTallat(t, kk));
    const fs = new Set(ks.map(kk => tria(m.get(kk))));
    return fs.size === 1 ? [...fs][0] : fs.size ? null : (k && m.has(k) ? null : "");
  }
  return {
    // d (data de la partida) és opcional: sense data, l'Elo no compta per a la protecció per data
    afegeix(nom, fide, elo, d) {
      if (!fide) return;
      fide = String(parseInt(fide, 10));   // còpia (vegeu partidaCompacta)
      const e = parseInt(elo, 10), mes = mesDe(d);
      if (e > 0 && e < 10000 && (mes >= 0 || d === undefined)) { let a = obs.get(fide); if (!a) obs.set(fide, a = []); a.push((mes >= 0 ? mes : 0) * 10000 + e); ordenat = false; }
      const k = nomNorm(nom);
      if (!k) return;
      let c = m.get(k);
      if (!c) { m.set(JSON.parse(JSON.stringify(k)), c = new Map()); tall = null; }
      c.set(fide, (c.get(fide) || 0) + 1);
    },
    // Jugador de la llista de FIDE trobat per al nom (només si el nom no s'ha vist mai amb cap número).
    // p = {id, any, elo}: l'Elo actual (estàndard) fa de referència d'ara si el número no surt mai amb Elo a les partides.
    afegeixFide(nom, p, ara = new Date()) {
      const k = nomNorm(nom), f = String(p.id);
      if (!k || m.has(k)) return false;
      m.set(k, new Map([[f, 1]])); tall = null;
      if (p.any) anys.set(f, +p.any);
      if (p.elo > 0 && !obs.has(f)) { obs.set(f, [(ara.getUTCFullYear() * 12 + ara.getUTCMonth()) * 10000 + +p.elo]); ordenat = false; }
      return true;
    },
    posaAny(fide, any) { if (any) anys.set(String(fide), +any); },
    anyDe(fide) { return anys.get(String(fide)) || 0; },
    // torna el número, o "" (desconegut o ambigu), o "elo" si el nom hi és però l'Elo no hi encaixa (o, mentre no se
    // sap l'any de naixement, si només hi encaixaria per ser jove: el número queda a senseAny)
    resol(nom, elo, d) {
      const f = numero(nom);
      if (!f) return "";
      const e = parseInt(elo, 10);
      if (!(e > 0)) { const any = anys.get(f), mes = mesDe(d); return any && mes >= 0 && Math.floor(mes / 12) - any < ELO.edatMin ? "elo" : f; }
      if (!ordenat) { for (const a of obs.values()) a.sort((x, y) => x - y); ordenat = true; }
      const q = eloQuadra(obs.get(f), d === undefined ? -1 : mesDe(d), e, anys.get(f));
      if (q === null) { senseAny.set(f, (senseAny.get(f) || 0) + 1); return "elo"; }
      return q ? f : "elo";
    },
    // el nom és conegut (encara que sigui ambigu o l'Elo no hi encaixi)?
    conegut(nom) { const k = nomNorm(nom); if (k && m.has(k)) return true; const t = nomTallat(nom); return !!t && numero(nom) !== ""; },
    senseAny,
    get mida() { return m.size; },
  };
}

// Tria, d'una resposta de la cerca de jugadors FIDE de Lichess (/api/fide/player?q=), el jugador que té exactament aquest
// nom (o que hi encaixa, si el nom és tallat). Si n'hi ha més d'un, cap (homònims).
// ple: la cerca n'ha donat 30 (el màxim de Lichess, sense ordre de rellevància): pot haver-hi homònims que no surten → cap.
export function triaFide(res, nom, ple = false) {
  const k = nomNorm(nom), t = nomTallat(nom);
  if (ple || (!k && !t)) return null;
  const bons = (res || []).filter(p => { const kp = nomNorm(p.name); return kp && (kp === k || encaixaTallat(t, kp)); });
  return new Set(bons.map(p => String(p.id))).size === 1 ? bons[0] : null;
}
// Paraules per buscar un nom a la cerca de FIDE de Lichess (només troba paraules senceres: sense el tros d'un nom tallat)
export function cercaFideDe(nom) {
  const t = nomTallat(nom);
  return t ? t.base : nomNorm(nom);
}
