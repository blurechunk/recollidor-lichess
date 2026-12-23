// El cron de reserva de GitHub sol saltar hores tard, quan el cron extern ja ha fet la lectura gran de la nit (23 des. 2026:
// es va fer dues vegades). Només per a les execucions del cron de GitHub: si a la D1 consta una lectura gran bona de fa
// menys de FINESTRA hores (m:li:salut, bona: true), avisa el workflow (saltar=1) i no es torna a fer.
// Davant del dubte (no es pot llegir, la darrera va anar malament o és massa vella), es fa.
import fs from "node:fs";
import { d1 } from "./d1.mjs";
import { desempaqueta } from "./comu.mjs";

export const FINESTRA = 20;   // hores: entre dues nits en passen 72 com a mínim

// Una lectura gran és bona si la C2 s'ha escrit sencera (és el que llegeix l'eina)
export const nitBona = inf => !!(inf.c2 && inf.c2.multi && inf.c2.escrites != null && !inf.c2.error && !inf.c2.errorEscriu && !inf.c2.tallat);

export function calSaltar(salut, ara = Date.now()) {
  if (!salut || salut.bona !== true || !Number.isFinite(salut.ts)) return false;
  const h = (ara / 1000 - salut.ts) / 3600;
  return h >= 0 && h < FINESTRA;
}

export async function jaFeta(db, ara = Date.now()) {
  try { const f = (await db.llegeix(["m:li:salut"])).get("m:li:salut"); return calSaltar(f ? desempaqueta(f.d) : null, ara); }
  catch (e) { return false; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let salta = false;
  try { salta = await jaFeta(d1(process.env.CF_API_TOKEN)); } catch (e) { /* sense base: es fa */ }
  console.log(salta ? "la lectura gran d'aquesta nit ja està feta: no es repeteix" : "cap lectura gran bona recent: es fa");
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `saltar=${salta ? 1 : 0}\n`);
}
