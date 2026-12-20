// Recol·lector · retransmissions de la COMUNITAT de Lichess (no surten als arxius mensuals, que només porten les oficials).
// Funcions sense xarxa (les fan servir comunitat.mjs i proves/prova-recollidor.mjs).
// Les retransmissions de la comunitat són de Lichess i dels seus usuaris i es poden compartir (CC BY-SA 4.0, citant Lichess).

// Senyals que un torneig es juga a Espanya (zona horària o lloc o nom)
const ESPANYA = /spain|españa|espanya|espana|catalunya|cataluña|catalonia|barcelona|madrid|val[eè]ncia|andaluc|galicia|asturias|canari|balear|mallorca|menorca|ibiza|eivissa|murcia|arag[oó]n|navarra|euskadi|pa[ií]s vasco|bilbao|sevilla|m[aá]laga|zaragoza|alicante|toledo|salamanca|burgos|lleida|girona|tarragona|sitges|badalona|sabadell|terrassa|granada|c[oó]rdoba|c[aá]diz|huelva|almer[ií]a|ja[eé]n|albacete|cuenca|extremadura|c[aá]ceres|badajoz|cantabria|santander|rioja|logro[nñ]o|escacs|ajedrez|xadrez|xake/i;
export function senyalEspanya(t) {
  const i = (t && t.info) || {};
  return /^(Europe\/Madrid|Atlantic\/Canary)$/.test(i.timeZone || "") || ESPANYA.test((i.location || "") + " " + ((t && t.name) || ""));
}
const dia = ms => ms ? new Date(ms).toISOString().slice(0, 10) : "";
// El que es desa de cada torneig al catàleg. esLlavor: torneig de les llavors (l'eina l'ha trobat en viu a rivals que
// juguen a Espanya): compta com a senyal d'Espanya encara que no porti zona horària ni lloc (15 des.: els de «josefeda»,
// la FEDA, no en porten, i el creador no entrava mai a la bola de neu).
// 18 des. (catàleg, peça 2 del pla «Lichess sense penjades»): també els oficials, amb el nom del grup (g) i les rondes
// (r: [id, nom, inici, acabada]) quan la resposta les porta.
// 19 des. (fase B): també les altres seccions del grup (gt: ids), perquè l'eina pugui triar la categoria sense Lichess.
export function resumTour(t, esLlavor = false, { grup = "", rondes = null, grupTours = null } = {}) {
  const d = (t.dates || []).filter(Boolean);
  const o = { nom: t.name || "", owner: t.communityOwner ? t.communityOwner.id : "", tier: t.tier || 0, esp: !!esLlavor || senyalEspanya(t),
    d: dia(d[0]), dl: dia(d[d.length - 1] || d[0]) };
  if (t.slug) o.slug = t.slug;
  if (grup) o.g = String(grup).slice(0, 120);
  if (Array.isArray(rondes) && rondes.length) o.r = rondes.map(x => [x.id, String(x.name || "").slice(0, 60), x.startsAt || 0, x.finishedAt || (x.finished ? 1 : 0)]);
  if (Array.isArray(grupTours) && grupTours.length) o.gt = grupTours.map(x => x.id).filter(id => /^[A-Za-z0-9]{8}$/.test(id) && id !== t.id);
  return o;
}
// Fusiona el que ja se sabia d'un torneig amb el que arriba ara (una llista sense rondes no esborra les que ja hi havia)
export function fusionaTour(vell, nou) {
  if (!vell) return nou;
  const o = { ...vell, ...nou, esp: !!(vell.esp || nou.esp) };
  if (!nou.r && vell.r) o.r = vell.r;
  if (!nou.g && vell.g) o.g = vell.g;
  if (!nou.slug && vell.slug) o.slug = vell.slug;
  if (!nou.gt && vell.gt) o.gt = vell.gt;
  if (!nou.tier && vell.tier) o.tier = vell.tier;
  if (!nou.owner && vell.owner) o.owner = vell.owner;
  if (!nou.dl && vell.dl) { o.d = vell.d; o.dl = vell.dl; }
  return o;
}
// Creadors que valen la pena: almenys un torneig de la comunitat amb senyal d'Espanya
export function creadorsEspanyols(tours) {
  const n = new Map();
  for (const t of tours.values()) if (t.owner && !t.tier && t.esp) n.set(t.owner, (n.get(t.owner) || 0) + 1);
  return n;
}
// Tornejos de la comunitat a baixar: senyal d'Espanya, o d'un creador que fa sobretot tornejos a Espanya.
// (Els que no s'hi juguen no fan mal: només hi entren les partides de la població; però es baixarien per res.)
export function candidats(tours) {
  const tot = new Map(), esp = creadorsEspanyols(tours);
  for (const t of tours.values()) if (t.owner && !t.tier) tot.set(t.owner, (tot.get(t.owner) || 0) + 1);
  return [...tours].filter(([, t]) => !t.tier && (t.esp || (t.owner && (esp.get(t.owner) || 0) * 2 >= (tot.get(t.owner) || 1)))).map(([id]) => id);
}
// Cal tornar-lo a baixar? Mai baixat, o encara recent quan es va baixar (pot ser que s'hi afegissin rondes o partides)
export const DIES_RECENT = 21;
export function calBaixar(t, baixat, ara = Date.now()) {
  if (!baixat) return true;
  const fi = Date.parse(t.dl || t.d || "") || 0;
  return baixat - fi < DIES_RECENT * 864e5 && ara - baixat > 2 * 864e5;
}

// Paraules d'un nom per a la cerca al catàleg: minúscules, sense accents ni signes («Barberà del Vallès» → «barbera del valles»)
export function paraulesNom(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/l·l/gi, "ll").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
// Fila de la taula «bc» de D1 a partir d'una entrada del catàleg
export function filaCataleg(id, t, v) {
  const j = {};
  if (t.slug) j.s = t.slug;
  if (t.g) j.g = t.g;
  if (t.r) j.r = t.r;
  if (t.gt && t.gt.length) j.t = t.gt;
  return { id, v, nom: t.nom || "", q: paraulesNom((t.g && !paraulesNom(t.nom).includes(paraulesNom(t.g)) ? t.g + " " : "") + t.nom), d: t.d || "", dl: t.dl || "",
    owner: t.owner || "", tier: t.tier || 0, esp: t.esp ? 1 : 0, j: JSON.stringify(j) };
}
