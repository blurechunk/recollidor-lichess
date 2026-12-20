// Recol·lector · un sol client per a TOTES les crides a lichess.org (peça 1 del pla «Lichess sense penjades»,
// claude/pla-lichess-sense-penjades.md, 18 des. 2026). Abans, comunitat.mjs, forats.mjs i fide-noms.mjs tenien cadascun
// el seu «get» amb regles diferents.
//  · Una crida cada vegada (regla de Lichess), amb un ritme mínim per a cada TIPUS de crida.
//  · Token d'un compte de Lichess (secret LICHESS_TOKEN, permís «study:read» i cap altre): només als tipus on Lichess el fa
//    servir (fitxes, rondes, PGN i llistes per creador). Mirat al codi de lila (18 des.): amb un token, aquests punts
//    exigeixen «study:read» (si no, 403 «Missing scope»); la cerca, /api/broadcast, /top i FIDE són «Anon» (el token no
//    hi fa res). Si Lichess rebutja el token (401/403), aquell tipus torna a anar sense token i l'informe ho diu.
//  · Dos pressupostos diferents: per IP (cerca de retransmissions, i les fitxes quan no hi ha token): 30 unitats cada
//    3 minuts, la pàgina N costa max(1, N/2); i el del compte (fitxes amb token, ~120 per minut).
//  · Després d'un 429: s'espera (Retry-After o 61 s) i NOMÉS aquell tipus va més a poc a poc (×2, fins a ×4; torna al
//    ritme normal a poc a poc, cada RECUPERA crides bones seguides).
//    Massa 429 d'un tipus → aquell tipus s'atura fins a l'execució següent (la resta continua).
//  · Pressupost per execució i tipus (crides i minuts) i informe de salut per tipus (salut()).
// Què torna json()/text(): el contingut; null si Lichess diu 404 (no existeix); undefined si ha fallat (error o xarxa:
// es pot tornar a provar més endavant); LIMITAT o ESGOTAT (tots dos amb «_429») si no s'ha fet per límit o pressupost.
import { UA, dorm } from "./comu.mjs";

// Resultat d'una crida que no s'ha fet o s'ha deixat estar: Lichess limita (429) o s'ha acabat el pressupost.
export const LIMITAT = Object.freeze({ _429: true });
export const ESGOTAT = Object.freeze({ _429: true, esgotat: true });

// Ritme mínim entre dues crides del mateix tipus (ms) i si fan servir el token
export const TIPUS = {
  cerca:  { gap: 6500, token: false, ip: true },    // /api/broadcast/search: sempre per IP (~10 per minut)
  fitxa:  { gap: 800,  token: true },               // /api/broadcast/<id>, /api/broadcast/-/-/<ronda>
  pgn:    { gap: 800,  token: true },               // /api/broadcast/<id>.pgn, /api/broadcast/round/<ronda>.pgn
  llista: { gap: 1000, token: true },               // /api/broadcast/by/<creador> (token); /api/broadcast i /top (Anon)
  fide:   { gap: 800,  token: false },              // /api/fide/player… (Anon: el token no hi fa res)
  web:    { gap: 1500, token: false },              // pàgines HTML (calendari de retransmissions)
  compte: { gap: 0,    token: true },               // /api/account (comprovar el token)
  altre:  { gap: 1000, token: false },
};
const GAP_IP = 6500;                 // fitxes sense token: comparteixen el comptador per IP de la cerca
export const IP_UNITATS = 30, IP_FINESTRA = 180e3;
export const MAX_429_TIPUS = 6;      // 429 d'un tipus en una execució abans d'aturar-lo
export const RECUPERA = 200;         // crides bones seguides per tornar a accelerar després d'un 429 (18 des.: FIDE anava a
                                     // la meitat de ritme tota l'execució per un sol 429)

export function tipusDe(url) {
  const u = new URL(url), p = u.pathname;
  if (p === "/api/account") return "compte";
  if (p === "/api/broadcast/search") return "cerca";
  if (p.startsWith("/api/fide/")) return "fide";
  if (/^\/api\/broadcast(\/top|\/by\/[^/]+)?\/?$/.test(p)) return "llista";
  if (/^\/api\/broadcast\/.+\.pgn$/.test(p)) return "pgn";
  if (p.startsWith("/api/broadcast/")) return "fitxa";
  if (!p.startsWith("/api/")) return "web";
  return "altre";
}
// Cost d'una pàgina de la cerca al comptador per IP (lila: searchPageCost = (page / 2).atLeast(1))
export function costCerca(url) {
  const p = parseInt(new URL(url).searchParams.get("page") || "1", 10) || 1;
  return Math.max(1, Math.floor(p / 2));
}

export function clientLichess({
  token = "", ua = UA, fetchFn = null, espera = dorm, ara = () => Date.now(),
  escala = 1,             // multiplica els ritmes (0 a les proves)
  espera429 = 61000,      // si Lichess no diu Retry-After
  esperaError = 5000,     // error de xarxa o resposta tallada
  pressupost = {},        // {tipus: {crides, minuts}}
  ipInicial = 25,         // unitats per IP disponibles en començar (no sabem què ha fet la IP abans)
  log = () => {},
} = {}) {
  token = String(token || "").trim();
  const st = {};
  const S = t => st[t] || (st[t] = { seguides: 0, crides: 0, ok: 0, nf: 0, errors: 0, xarxa: 0, n429: 0, esperaMs: 0, ms: 0, factor: 1, darrera: 0, primera: 0, aturat: "", senseToken: false });
  const ip = { unitats: ipInicial, ts: ara(), esperaMs: 0 };
  let cua = Promise.resolve();
  let agent = ua;

  const usaToken = t => !!token && TIPUS[t].token && !S(t).senseToken;
  const perIp = t => TIPUS[t].ip || (t === "fitxa" && !usaToken(t));

  function queda(t) {
    const s = S(t), p = pressupost[t];
    if (s.aturat) return false;
    if (!p) return true;
    if (p.crides != null && s.crides >= p.crides) return false;
    if (p.minuts != null && s.primera && ara() - s.primera > p.minuts * 60e3) return false;
    return true;
  }
  async function ritme(t, url) {
    const s = S(t);
    const gap = (perIp(t) ? Math.max(GAP_IP, TIPUS[t].gap) : TIPUS[t].gap) * s.factor * escala;
    const w = s.darrera + gap - ara();
    if (w > 0) { s.esperaMs += w; await espera(w); }
    if (perIp(t) && escala) {
      const cost = t === "cerca" ? costCerca(url) : 1;
      for (;;) {
        const n = ara();
        ip.unitats = Math.min(IP_UNITATS, ip.unitats + (n - ip.ts) * IP_UNITATS / IP_FINESTRA); ip.ts = n;
        if (ip.unitats >= cost) { ip.unitats -= cost; break; }
        const w2 = Math.ceil((cost - ip.unitats) * IP_FINESTRA / IP_UNITATS);
        ip.esperaMs += w2; s.esperaMs += w2; await espera(w2);
      }
    }
  }
  async function fes(url, { text = false, max429 = 2, accept } = {}) {
    if (new URL(url).hostname !== "lichess.org") throw new Error("el client de Lichess només parla amb lichess.org: " + url);
    const t = tipusDe(url), s = S(t);
    if (s.aturat) return LIMITAT;
    if (!queda(t)) { s.aturat = s.aturat || "pressupost"; return ESGOTAT; }
    let n429 = 0, errors = 0, voltes = 0;
    for (;;) {
      if (++voltes > 12) { s.errors++; return undefined; }   // per si de cas: mai un bucle sense fi
      await ritme(t, url);
      s.crides++; if (!s.primera) s.primera = ara();
      const h = { "User-Agent": agent, Accept: accept || (text ? "*/*" : "application/json") };
      const amb = usaToken(t);
      if (amb) h.Authorization = "Bearer " + token;
      const t0 = ara();
      let r;
      try {
        r = await (fetchFn || globalThis.fetch)(url, { headers: h });
        s.darrera = ara();
        if (r.status === 429) {
          s.n429++; n429++; s.seguides = 0;
          if (perIp(t)) ip.unitats = 0;
          s.factor = Math.min(4, s.factor * 2);
          if (s.n429 >= MAX_429_TIPUS) { s.aturat = "429"; log(`lichess: massa 429 de «${t}», s'atura fins a l'execució següent`); return LIMITAT; }
          if (n429 > max429) return LIMITAT;
          const ra = r.headers && r.headers.get ? parseInt(r.headers.get("retry-after") || "", 10) : NaN;
          const w = (ra > 0 ? ra * 1000 : espera429) * (escala ? 1 : 0);
          s.esperaMs += w; await espera(w);
          continue;
        }
        if ((r.status === 401 || r.status === 403) && amb) {
          s.senseToken = true;   // el token no serveix per a aquest tipus: sense token a partir d'ara
          log(`lichess: Lichess ha rebutjat el token per a «${t}» (HTTP ${r.status}); continua sense token`);
          continue;
        }
        const b = await r.text();   // dins del try: Lichess de vegades talla la connexió a mitja resposta (16 des.)
        s.darrera = ara(); s.ms += ara() - t0;
        if (r.status === 404) { s.nf++; return null; }
        if (r.status !== 200) { s.errors++; return undefined; }
        // després de RECUPERA crides bones seguides, el tipus torna a anar el doble de ràpid (fins al ritme normal)
        if (++s.seguides >= RECUPERA && s.factor > 1) { s.factor /= 2; s.seguides = 0; }
        if (text) { s.ok++; return b; }
        try { const j = JSON.parse(b); s.ok++; return j; } catch { s.errors++; return undefined; }
      } catch {
        s.darrera = ara(); s.xarxa++;
        if (++errors >= 5) { s.errors++; return undefined; }
        await espera(esperaError * (escala ? 1 : 0));
      }
    }
  }
  // Una crida cada vegada: totes passen per la mateixa cua
  function peticio(url, opc) {
    const p = cua.then(() => fes(url, opc));
    cua = p.catch(() => {});
    return p;
  }

  return {
    json: (url, opc = {}) => peticio(url, { ...opc, text: false }),
    text: (url, opc = {}) => peticio(url, { ...opc, text: true }),
    // ndjson (p. ex. /api/broadcast): una llista d'objectes; null si falla
    async ndjson(url, opc = {}) {
      const b = await peticio(url, { ...opc, text: true, accept: "application/x-ndjson" });
      if (b == null || b._429) return b;
      return b.split("\n").map(l => l.trim()).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    },
    queda,
    // Comprova el token i afegeix l'usuari de Lichess al User-Agent com a contacte (Lichess ho demana per a l'ús de l'API).
    // No es desa ni s'escriu enlloc més (els informes només diuen si hi ha token).
    async comprovaToken() {
      if (!token) return { token: false };
      const j = await peticio("https://lichess.org/api/account", {});
      if (j && j.id) { agent = `${ua.replace(/\)$/, "")}; contacte: lichess.org/@/${j.id})`; return { token: true }; }
      if (S("compte").senseToken) { token = ""; return { token: false, rebutjat: true }; }
      return { token: true, noComprovat: true };
    },
    get teToken() { return !!token; },
    salut() {
      const perTipus = {};
      for (const [t, s] of Object.entries(st)) perTipus[t] = { crides: s.crides, ok: s.ok, noTrobades: s.nf, errors: s.errors, xarxa: s.xarxa,
        n429: s.n429, esperaS: Math.round(s.esperaMs / 1000), segons: Math.round(s.ms / 1000), ...(s.factor > 1 ? { factor: s.factor } : {}),
        ...(s.aturat ? { aturat: s.aturat } : {}), ...(s.senseToken ? { tokenRebutjat: true } : {}), perIp: perIp(t) };
      return { token: !!token, perTipus, ip: { esperaS: Math.round(ip.esperaMs / 1000) } };
    },
  };
}
