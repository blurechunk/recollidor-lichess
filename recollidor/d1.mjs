// Accés a la base D1 de l'índex de bases (Cloudflare) per l'API REST, amb el token CF_API_TOKEN.
// Taula: idx (k TEXT PRIMARY KEY, v INTEGER, d TEXT) WITHOUT ROWID (la crea el Worker; vegeu worker/worker.js).
// El recol·lector només escriu files seves: «f<FIDE>:li», «m:li», «m:li:h»… Les dels entrenadors no les toca mai.
// El compte de Cloudflare i la base D1 arriben com a secrets (CF_COMPTE, CF_D1): no són al codi (repo públic).
import { dorm } from "./comu.mjs";

// Claus que el recol·lector pot escriure o esborrar: les seves files de partides, l'estat, la salut, l'informe detallat
// (m:li:informe; als registres públics només hi van xifres), les llavors (m:li:llavors, les puja el workflow privat) i
// els trossos del traspàs de la memòria entre repos (m:li:tr:<n>, fase C)
export const CLAU_PROPIA = /^(f\d+:li|m:li|m:li:h|m:li:salut|m:li:informe|m:li:llavors|m:li:batec|m:li:tr:\d{1,3})$/;
// Catàleg de retransmissions de Lichess (18 des., peça 2 del pla «Lichess sense penjades»): taula pròpia «bc», una fila
// per retransmissió. q = paraules del nom normalitzades (per a la cerca del Worker); j = JSON amb slug, grup i rondes.
export const TAULA_BC = "CREATE TABLE IF NOT EXISTS bc (id TEXT PRIMARY KEY, v INTEGER, nom TEXT, q TEXT, d TEXT, dl TEXT, owner TEXT, tier INTEGER, esp INTEGER, j TEXT) WITHOUT ROWID";
// Índex per data de canvi: el Worker (bc-llista) envia a l'eina només les files canviades des de la darrera vegada
export const INDEX_BC = "CREATE INDEX IF NOT EXISTS bc_v ON bc (v)";
const COLS_BC = ["id", "v", "nom", "q", "d", "dl", "owner", "tier", "esp", "j"];

export function d1(token, { fetchFn = fetch, compte = process.env.CF_COMPTE, base = process.env.CF_D1, espera = dorm } = {}) {
  token = String(token || "").trim();
  if (!token) throw new Error("falta CF_API_TOKEN");
  compte = String(compte || "").trim(); base = String(base || "").trim();
  if (!/^[0-9a-f]{32}$/.test(compte)) throw new Error("falta CF_COMPTE (identificador del compte de Cloudflare)");
  if (!/^[0-9a-f-]{36}$/.test(base)) throw new Error("falta CF_D1 (identificador de la base D1)");
  const url = `https://api.cloudflare.com/client/v4/accounts/${compte}/d1/database/${base}/query`;
  const stats = { crides: 0, repeticions: 0 };
  async function query(sql, params = []) {
    for (let intent = 1; ; intent++) {
      stats.crides++;
      let r, j;
      try {
        r = await fetchFn(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ sql, params }) });
        j = await r.json().catch(() => null);
      } catch (e) { j = null; r = { status: 0 }; }
      if (r.status === 200 && j && j.success) return j.result && j.result[0] ? j.result[0] : { results: [] };
      const err = (j && j.errors && j.errors.map(e => e.message).join("; ")) || "HTTP " + r.status;
      const reintent = r.status === 0 || r.status === 429 || r.status >= 500;
      if (!reintent || intent >= 6) throw new Error("D1: " + err);
      stats.repeticions++;
      await espera(Math.min(60000, 2000 * 2 ** (intent - 1)));
    }
  }
  // Llegeix files (com a molt 90 claus per consulta)
  async function llegeix(claus) {
    const out = new Map();
    for (let i = 0; i < claus.length; i += 90) {
      const tros = claus.slice(i, i + 90);
      const r = await query("SELECT k, v, d FROM idx WHERE k IN (" + tros.map(() => "?").join(",") + ")", tros);
      for (const f of r.results || []) out.set(f.k, { v: f.v, d: f.d });
    }
    return out;
  }
  // Escriu files [{k, v, d}] (inserir o substituir), en lots de com a molt 30 files i ~1,5 MB
  async function escriu(files) {
    for (const f of files) if (!CLAU_PROPIA.test(f.k)) throw new Error("clau que no és del recol·lector: " + f.k);
    let lot = [], mida = 0, fetes = 0;
    const envia = async () => {
      if (!lot.length) return;
      await query("INSERT INTO idx (k, v, d) VALUES " + lot.map(() => "(?, ?, ?)").join(", ") + " ON CONFLICT(k) DO UPDATE SET v = excluded.v, d = excluded.d",
        lot.flatMap(f => [f.k, f.v, f.d]));
      fetes += lot.length; lot = []; mida = 0;
    };
    for (const f of files) {
      if (lot.length >= 30 || (lot.length && mida + f.d.length > 1500000)) await envia();
      lot.push(f); mida += f.d.length;
    }
    await envia();
    return fetes;
  }
  async function esborra(claus) {
    for (const k of claus) if (!CLAU_PROPIA.test(k)) throw new Error("clau que no és del recol·lector: " + k);
    for (let i = 0; i < claus.length; i += 90) {
      const tros = claus.slice(i, i + 90);
      await query("DELETE FROM idx WHERE k IN (" + tros.map(() => "?").join(",") + ")", tros);
    }
  }
  // Escriu files del catàleg [{id, v, nom, q, d, dl, owner, tier, esp, j}] (inserir o substituir). D1 admet com a molt
  // 100 paràmetres per consulta: 9 files de 10 columnes.
  async function escriuCataleg(files) {
    if (!files.length) return 0;
    await query(TAULA_BC);
    await query(INDEX_BC);
    let fetes = 0;
    for (let i = 0; i < files.length; i += 9) {
      const lot = files.slice(i, i + 9);
      for (const f of lot) if (!/^[A-Za-z0-9]{8}$/.test(f.id)) throw new Error("id de retransmissió estrany: " + f.id);
      await query("INSERT INTO bc (" + COLS_BC.join(", ") + ") VALUES " + lot.map(() => "(" + COLS_BC.map(() => "?").join(", ") + ")").join(", ")
        + " ON CONFLICT(id) DO UPDATE SET " + COLS_BC.slice(1).map(c => `${c} = excluded.${c}`).join(", "), lot.flatMap(f => COLS_BC.map(c => f[c] ?? null)));
      fetes += lot.length;
    }
    return fetes;
  }
  return { query, llegeix, escriu, esborra, escriuCataleg, stats };
}
