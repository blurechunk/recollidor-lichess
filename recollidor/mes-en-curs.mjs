// Recol·lector · MES EN CURS (fase C, 20 des. 2026): l'arxiu mensual oficial de Lichess es publica a mitjan mes següent,
// i fins aleshores les partides oficials del mes no eren a la base (fins a ~6 setmanes de retard). Cada nit es baixen
// sencers (/api/broadcast/<id>.pgn, amb el token) els tornejos oficials del catàleg que es juguen després de l'últim
// arxiu publicat, i es llegeixen com un arxiu oficial més. Quan surt l'arxiu del mes, les partides repetides es treuen
// soles (clauDup: mana l'arxiu, que va primer) i els tornejos ja coberts s'esborren d'aquí.
// També fa que la nit no esborri el que han afegit els batecs (batec.mjs) a les files dels jugadors.
// PGN a <DIR>/<id>.pgn i estat a <DIR>/mes.json (dins /tmp/lichess-comunitat, que ja és a la memòria de GitHub).
import fs from "node:fs";
import { tornejosDelMes, calBaixarMes } from "./batec-lib.mjs";

export const PRESSUPOST_MES = 400;   // baixades per nit (~0,8 s cadascuna, més la mida)

export async function recullMes({ DIR, tours, darrerMes, li, log = console.log, ara = Date.now(), pressupost = PRESSUPOST_MES }) {
  fs.mkdirSync(DIR, { recursive: true });
  const fEstat = `${DIR}/mes.json`;
  let estat = { baixats: {} };
  try { estat = Object.assign(estat, JSON.parse(fs.readFileSync(fEstat, "utf8"))); } catch {}
  const ids = tornejosDelMes(tours, darrerMes, ara), dins = new Set(ids);
  const st = { tornejos: ids.length, baixats: 0, fallats: 0, mb: 0, esborrats: 0, pendents: 0 };
  // els tornejos que ja cobreix l'arxiu mensual (o que ja no són del mes en curs) fora
  for (const f of fs.readdirSync(DIR)) {
    const m = /^([A-Za-z0-9]{8})\.pgn$/.exec(f);
    if (m && !dins.has(m[1])) { fs.unlinkSync(`${DIR}/${f}`); delete estat.baixats[m[1]]; st.esborrats++; }
  }
  for (const id of ids) {
    const f = `${DIR}/${id}.pgn`;
    if (fs.existsSync(f) && !calBaixarMes(tours.get(id), estat.baixats[id], ara)) continue;
    if (st.baixats + st.fallats >= pressupost) { st.pendents++; continue; }
    const pgn = await li.text(`https://lichess.org/api/broadcast/${id}.pgn`);
    if (pgn == null || pgn._429) { st.fallats++; continue; }   // es tornarà a provar la nit següent
    fs.writeFileSync(f, pgn);
    estat.baixats[id] = ara; st.baixats++; st.mb += pgn.length / 1e6;
    if (st.baixats % 25 === 0) fs.writeFileSync(fEstat, JSON.stringify(estat));
  }
  fs.writeFileSync(fEstat, JSON.stringify(estat));
  st.mb = Math.round(st.mb * 10) / 10;
  const arxius = ids.map(id => `${DIR}/${id}.pgn`).filter(f => fs.existsSync(f));
  st.arxius = arxius.length;
  log(`mes en curs (després de ${darrerMes}): ${JSON.stringify(st)}`);
  return { arxius, resum: st };
}
