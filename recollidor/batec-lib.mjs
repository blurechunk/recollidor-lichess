// Recol·lector · BATEC (fase C, peça 3 del pla «Lichess sense penjades», 20 des. 2026): funcions sense xarxa (les fan
// servir batec.mjs, mes-en-curs.mjs i proves/prova-recollidor.mjs).
import { empaqueta } from "./comu.mjs";
import { clauDup, LI_BASE, LI_MAX_FILA } from "./lichess-lib.mjs";

const H = 3600e3, D = 864e5;
export const RONDA_ACABADA = 8 * H;    // una ronda que va començar fa més de 8 h i no és «en joc» es dona per acabada
export const DIES_BATEC = 4;           // rondes que el batec mira: les que van començar els últims 4 dies
export const DIES_FETES = 15;          // les rondes ja fetes es recorden 15 dies (després ja no entren a DIES_BATEC)

// Ronda acabada? (Lichess: finished / finishedAt; algunes retransmissions no es tanquen mai: per l'hora d'inici)
export function rondaFeta(r, ara = Date.now()) {
  if (!r) return false;
  if (r.finished === true || r.finishedAt) return true;
  if (r.ongoing) return false;
  return !!r.startsAt && ara - r.startsAt > RONDA_ACABADA;
}

// Rondes que el batec ha de baixar: de tornejos oficials o de la comunitat amb senyal d'Espanya (esp), acabades,
// començades els últims DIES_BATEC dies i que encara no s'han fet. Primer les més antigues (no es queden enrere).
// tours: [{id, tier, esp, rounds: [{id, startsAt, finished, finishedAt, ongoing}]}]
export function rondesNoves(tours, fetes = {}, ara = Date.now(), dies = DIES_BATEC) {
  const vist = new Set(), out = [];
  for (const t of tours) {
    if (!t || !(t.tier || t.esp)) continue;
    for (const r of t.rounds || []) {
      if (!r || !/^[A-Za-z0-9]{8}$/.test(r.id || "") || vist.has(r.id) || fetes[r.id]) continue;
      vist.add(r.id);
      const ini = r.startsAt || 0;
      if (!ini || ara - ini > dies * D || !rondaFeta(r, ara)) continue;
      out.push({ tour: t.id, ronda: r.id, ini });
    }
  }
  return out.sort((a, b) => a.ini - b.ini);
}

// Treu les rondes fetes velles del registre
export function podaFetes(fetes = {}, ara = Date.now(), dies = DIES_FETES) {
  return Object.fromEntries(Object.entries(fetes).filter(([, t]) => ara - t < dies * D));
}

// Afegeix partides noves a la fila d'un jugador (fila: {b, g} desempaquetada o null). Sense repetides (clauDup, la mateixa
// regla que la nit), per data, i com a molt LI_MAX_FILA (es treuen les més velles, com construeixFiles).
export function afegeixAFila(fila, nous, ts) {
  const g = ((fila && fila.g) || []).slice();
  const claus = new Set(g.map(clauDup));
  let afegides = 0;
  for (const x of nous) { const k = clauDup(x); if (claus.has(k)) continue; claus.add(k); g.push(x); afegides++; }
  if (!afegides) return { afegides: 0 };
  g.sort((a, b) => String(a[7]).localeCompare(String(b[7])));
  let l = g, d = empaqueta({ b: { [LI_BASE]: ts }, g: l });
  while (d.length > LI_MAX_FILA && l.length > 50) { l = l.slice(Math.ceil(l.length * 0.1)); d = empaqueta({ b: { [LI_BASE]: ts }, g: l }); }
  return { afegides, d, n: l.length };
}

// Mes en curs (per a la nit): tornejos oficials del catàleg que es juguen després de l'últim arxiu mensual publicat.
// darrerMes: «2026-11» → els que acaben el 2026-12-01 o després i ja han començat.
export function primerDiaDespres(darrerMes) {
  const [a, m] = String(darrerMes).split("-").map(Number);
  return new Date(Date.UTC(m === 12 ? a + 1 : a, m === 12 ? 0 : m, 1)).toISOString().slice(0, 10);
}
export function tornejosDelMes(tours, darrerMes, ara = Date.now()) {
  const inici = primerDiaDespres(darrerMes), avui = new Date(ara).toISOString().slice(0, 10);
  const out = [];
  for (const [id, t] of tours) if (t && t.tier && t.dl && t.dl >= inici && (t.d || t.dl) <= avui) out.push(id);
  return out.sort();
}
// Cal tornar a baixar un torneig del mes? Mai baixat; o baixat abans que acabés (+1,5 dies de marge) i fa més de 20 h
export function calBaixarMes(t, baixat, ara = Date.now()) {
  if (!baixat) return true;
  const fi = Date.parse((t && t.dl) || "") || 0;
  if (fi && baixat > fi + 1.5 * D) return false;
  return ara - baixat > 20 * H;
}
