// Traspàs de la memòria del recol·lector entre repos (fase C, 20 des.: el recol·lector passa del repo privat a un de
// públic, i la memòria de GitHub Actions no passa d'un repo a l'altre). Només la carpeta petita /tmp/lichess-comunitat
// (catàleg i cursors, PGN de la comunitat i dels forats, resultats de FIDE…); els arxius mensuals (~800 MB) es tornen a
// baixar de database.lichess.org.
//   node recollidor/traspas.mjs desa      (repo privat) carpeta → tar.gz → trossos «m:li:tr:<n>» a la D1
//   node recollidor/traspas.mjs recupera  (repo públic) si la carpeta és buida i hi ha trossos, els torna a ajuntar
//   node recollidor/traspas.mjs esborra   (repo públic, després d'una execució bona) treu els trossos de la D1
// Al registre, només xifres.
import fs from "node:fs";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { d1 } from "./d1.mjs";

export const DIR = "/tmp/lichess-comunitat";
export const TROS = 1400000;          // bytes de base64 per fila (el recol·lector escriu files de fins a ~1,8 MB)
export const MAX_TROSSOS = 400;       // ~560 MB: molt més del que caldrà (m:li:tr:<n>, n de 0 a 999)
const MARCA = ".traspas";

const sha = b => crypto.createHash("sha256").update(b).digest("hex");

// Parteix un Buffer en trossos de base64 amb una capçalera al tros 0
export function enTrossos(buf, mida = TROS) {
  const b64 = buf.toString("base64"), parts = [];
  for (let i = 0; i < b64.length; i += mida) parts.push(b64.slice(i, i + mida));
  if (parts.length > MAX_TROSSOS) throw new Error(`massa gran per traspassar: ${parts.length} trossos`);
  return { cap: { n: parts.length, bytes: buf.length, sha: sha(buf) }, parts };
}
export function ajunta(cap, parts) {
  if (parts.length !== cap.n || parts.some(p => typeof p !== "string")) throw new Error("hi falten trossos");
  const buf = Buffer.from(parts.join(""), "base64");
  if (buf.length !== cap.bytes || sha(buf) !== cap.sha) throw new Error("el traspàs no quadra (mida o empremta)");
  return buf;
}
const claus = n => Array.from({ length: n }, (_, i) => "m:li:tr:" + i);

export async function desa(db, { dir = DIR, log = console.log } = {}) {
  if (!fs.existsSync(dir) || !fs.readdirSync(dir).length) throw new Error("no hi ha memòria per traspassar a " + dir);
  const tgz = execFileSync("tar", ["-czf", "-", "-C", dir, "."], { maxBuffer: 2e9 });
  const { cap, parts } = enTrossos(tgz);
  // el tros 0 porta la capçalera; s'escriu l'últim, perquè «recupera» no vegi mai un traspàs a mitges
  const files = parts.map((p, i) => ({ k: "m:li:tr:" + (i + 1), v: 1, d: p }));
  for (const f of files) await db.escriu([f]);
  await db.escriu([{ k: "m:li:tr:0", v: 1, d: JSON.stringify(cap) }]);
  log(`traspàs desat: ${Math.round(cap.bytes / 1e5) / 10} MB comprimits en ${cap.n} trossos`);
  return cap;
}

export async function recupera(db, { dir = DIR, log = console.log } = {}) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) { log("traspàs: la memòria ja hi és (no cal recuperar res)"); return null; }
  const f0 = (await db.llegeix(["m:li:tr:0"])).get("m:li:tr:0");
  if (!f0) { log("traspàs: no n'hi ha cap a la D1 (es començarà de zero)"); return null; }
  const cap = JSON.parse(f0.d);
  const llegides = await db.llegeix(claus(cap.n + 1).slice(1));
  const parts = claus(cap.n + 1).slice(1).map(k => llegides.has(k) ? llegides.get(k).d : null);
  const buf = ajunta(cap, parts);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xzf", "-", "-C", dir], { input: buf, maxBuffer: 2e9 });
  fs.writeFileSync(`${dir}/${MARCA}`, JSON.stringify({ n: cap.n, t: Date.now() }));
  log(`traspàs recuperat: ${Math.round(cap.bytes / 1e5) / 10} MB, ${cap.n} trossos, ${fs.readdirSync(dir).length} elements a la carpeta`);
  return cap;
}

// Treu els trossos de la D1 un cop la memòria ja és a la del repo nou (després d'una execució bona en mode «escriu»)
export async function esborra(db, { dir = DIR, log = console.log, forca = false } = {}) {
  const marca = `${dir}/${MARCA}`;
  if (!forca && !fs.existsSync(marca)) { log("traspàs: res a esborrar"); return 0; }
  const f0 = (await db.llegeix(["m:li:tr:0"])).get("m:li:tr:0");
  const n = f0 ? JSON.parse(f0.d).n : 0;
  if (f0) await db.esborra(claus(n + 1));
  if (fs.existsSync(marca)) fs.unlinkSync(marca);
  log(`traspàs: ${f0 ? n + 1 : 0} files esborrades de la D1`);
  return n;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ordre = process.argv[2];
  const db = d1(process.env.CF_API_TOKEN);
  if (ordre === "desa") await desa(db);
  else if (ordre === "recupera") await recupera(db);
  else if (ordre === "esborra") await esborra(db, { forca: process.argv[3] === "--forca" });
  else { console.error("ordre: desa | recupera | esborra"); process.exit(2); }
}
