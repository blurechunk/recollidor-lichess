// Recol·lector (Fase 1 del pla del màxim de partides, claude/pla-maxim-partides.md): funcions comunes.
// Corre a GitHub Actions (no al navegador). Només dades públiques; escriu a la base D1 de l'índex de bases
// (Cloudflare) amb el token CF_API_TOKEN (secret del repo), en files pròpies que l'eina v56 no llegeix.
import fs from "node:fs";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import readline from "node:readline";

// User-Agent: el contacte (l'usuari de Lichess del token) l'hi afegeix lichess-client.mjs en temps d'execució
export const UA = "Mozilla/5.0 (compatible; recollidor-lichess/1.0; club d'escacs, sense ànim de lucre)";

// Repo públic: als registres i a l'informe públic només hi poden anar xifres. nomesXifres() es queda amb els números i
// els booleans d'un objecte (recursivament) i treu tots els textos (noms de jugadors, de tornejos, identificadors…).
export function nomesXifres(x, fondaria = 0) {
  if (typeof x === "number" || typeof x === "boolean") return x;
  if (!x || typeof x !== "object" || fondaria > 6) return undefined;
  if (Array.isArray(x)) { const l = x.map(y => nomesXifres(y, fondaria + 1)).filter(y => y !== undefined); return l.length ? l : undefined; }
  const o = {};
  for (const [k, v] of Object.entries(x)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) continue;   // claus que no semblen un nom de camp (p. ex. un usuari o un id) fora
    const y = nomesXifres(v, fondaria + 1);
    if (y !== undefined) o[k] = y;
  }
  return Object.keys(o).length ? o : undefined;
}
export const dorm = ms => new Promise(r => setTimeout(r, ms));

// Llegeix un PGN en flux (sortida d'una ordre de shell) i crida onGame({h, mv}) per a cada partida.
// «for await»: la lectura s'atura mentre es processa (sense això, l'arxiu descomprimit omple la memòria).
export async function llegeixPgn(ordre, onGame) {
  const ch = spawn("bash", ["-o", "pipefail", "-c", ordre], { stdio: ["ignore", "pipe", "inherit"] });
  const fi = new Promise(res => ch.on("close", code => res(code)));
  const rl = readline.createInterface({ input: ch.stdout, crlfDelay: Infinity });
  let n = 0;
  const parser = pgnParser(g => { n++; onGame(g); });
  for await (const raw of rl) parser.linia(raw);
  parser.acaba();
  const code = await fi;
  if (code !== 0) throw new Error(`ordre acabada amb ${code}: ${ordre}`);
  return n;
}
// El mateix, línia a línia (per a les proves)
export function pgnParser(onGame) {
  let h = {}, mv = [], enJugades = false;
  const tanca = () => { if (Object.keys(h).length) onGame({ h, mv: mv.join(" ") }); h = {}; mv = []; enJugades = false; };
  return {
    linia(raw) {
      const l = raw.trim();
      if (!l) { if (enJugades) tanca(); return; }
      if (l[0] === "[") {
        const m = /^\[(\w+)\s+"(.*)"\]$/.exec(l);
        if (m) { if (enJugades) tanca(); h[m[1]] = m[2]; return; }
      }
      enJugades = true; mv.push(l);
    },
    acaba: tanca,
  };
}

// Jugades en SAN separades per espais, sense números, comentaris, variants ni resultat
export function netejaJugades(mv) {
  return String(mv || "").replace(/\{[^}]*\}/g, " ").replace(/\([^()]*\)/g, " ").replace(/\$\d+/g, " ").replace(/[!?]+/g, "")
    .replace(/\d+\.(\.\.)?/g, " ").replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, " ").replace(/\s+/g, " ").trim();
}

// Jugadors de federació ESP a la llista de FIDE (desembre 2026; baixada des del navegador, GitHub no arriba a FIDE)
export function espIds(arxiu = new URL("./esp-fide.b64", import.meta.url)) {
  const txt = zlib.gunzipSync(Buffer.from(fs.readFileSync(arxiu, "utf8").trim(), "base64")).toString();
  let p = 0; return new Set(txt.split(",").map(d => String(p += parseInt(d, 36))));
}

export function fideDe(x) { const s = String(x || "").replace(/\D/g, ""); return s && s !== "0" ? s : ""; }

// Fila de l'índex en el mateix format que les bases de l'eina (25-index-bases.js): base64(gzip(JSON))
export function empaqueta(o) { return zlib.gzipSync(Buffer.from(JSON.stringify(o)), { level: 9 }).toString("base64"); }
export function desempaqueta(d) { return JSON.parse(zlib.gunzipSync(Buffer.from(d, "base64")).toString()); }
export function empremta(x) { return crypto.createHash("sha1").update(typeof x === "string" ? x : JSON.stringify(x)).digest("base64").slice(0, 12); }
