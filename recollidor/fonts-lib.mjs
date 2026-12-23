// Etiquetes de font (22 des. 2026): d'on surt cada partida de la base (taula pt de la C2). Funcions sense xarxa.
// Una partida pot ser en més d'una font, i es guarden totes: si una no es pot fer servir per a una cosa i l'altra sí, val l'altra.
//   pt.f  NULL = només de les retransmissions oficials de Lichess (gairebé totes: així no ocupen res); si no, un JSON
//         [[codi, referència?], …]. Sense referència, és la de la partida (posició 12: torneig/partida o ronda/partida de Lichess).
//   pt.a  quan va entrar (segons); NULL a les de la càrrega inicial (val pt.v).
// Què es pot fer amb cada font NO és aquí ni a cada partida: és a la fitxa de la font (taula «fonts»). Si canvien les
// condicions d'una font, es canvia la fitxa i no cal tocar cap partida.
export const FONT_OFICIAL = "li";      // retransmissions oficials de Lichess
export const FONT_COMUNITAT = "lc";    // retransmissions de la comunitat, a Lichess
export const FONTS_PROPIES = [FONT_OFICIAL, FONT_COMUNITAT];   // les que posa i treu aquest recol·lector; les altres no les toca mai
export const CODI_FONT = /^[a-z][a-z0-9]{1,11}$/;
export const COLUMNES_FONT = ["ALTER TABLE pt ADD COLUMN f TEXT", "ALTER TABLE pt ADD COLUMN a INTEGER"];
export const TAULA_FONTS = "CREATE TABLE IF NOT EXISTS fonts (id TEXT PRIMARY KEY, nom TEXT NOT NULL, us TEXT NOT NULL, llicencia TEXT, url TEXT, atribucio TEXT, revisat TEXT, nota TEXT) WITHOUT ROWID";

// Text de la columna → llista [[codi, ref?], …]
export function llegeixFonts(f) {
  if (f == null || f === "") return [[FONT_OFICIAL]];
  let l; try { l = JSON.parse(f); } catch { l = null; }
  if (!Array.isArray(l) || !l.every(x => Array.isArray(x) && CODI_FONT.test(x[0]))) throw new Error("etiqueta de font estranya: " + String(f).slice(0, 80));
  return l;
}
// Llista → text de la columna (null si només és de les oficials). Sense repetides i sempre en el mateix ordre.
export function escriuFonts(llista) {
  const m = new Map();
  for (const [c, r] of llista) { if (!CODI_FONT.test(c)) throw new Error("codi de font estrany: " + c); if (!m.has(c) || (!m.get(c) && r)) m.set(c, r || ""); }
  if (!m.size) throw new Error("una partida ha de tenir alguna font");
  const pes = c => { const i = FONTS_PROPIES.indexOf(c); return i < 0 ? 9 : i; };
  const l = [...m].sort((a, b) => pes(a[0]) - pes(b[0]) || a[0].localeCompare(b[0])).map(([c, r]) => (r ? [c, r] : [c]));
  return l.length === 1 && l[0][0] === FONT_OFICIAL && !l[0][1] ? null : JSON.stringify(l);
}
// Fonts d'una partida després d'aquesta execució: les del recol·lector, les d'ara; les altres, com estaven
export function ajuntaFonts(actual, meves) {
  return [...meves, ...llegeixFonts(actual).filter(x => !FONTS_PROPIES.includes(x[0]))];
}
export const teAltresFonts = f => llegeixFonts(f).some(x => !FONTS_PROPIES.includes(x[0]));

// Registre de fonts d'una execució: afegeix(id, font, ref, primera) per a cada partida llegida; canvis(estatF) diu quines
// etiquetes de la D1 s'han de canviar. Només recorda les que no són «una sola vegada, oficial».
export function nouRegistreFonts() {
  const meves = new Map(), st = { oficials: 0, comunitat: 0, totesDues: 0 };
  return {
    st,
    afegeix(id, font, ref, primera) {
      if (primera) { if (font !== FONT_OFICIAL) meves.set(id, [[font]]); return; }
      const l = meves.get(id) || [[FONT_OFICIAL]];
      if (l.some(x => x[0] === font)) return;
      l.push(ref ? [font, ref] : [font]); meves.set(id, l);
    },
    de: id => meves.get(id) || [[FONT_OFICIAL]],
    // vistes: Set d'ids d'aquesta execució; estatF: Map id → text de la D1 (només les que en tenen). → [{id, f}]
    canvis(vistes, estatF) {
      const out = [];
      const mira = (id, llista) => { const f = escriuFonts(llista); if (f !== (estatF.get(id) ?? null)) out.push({ id, f }); };
      for (const [id, l] of meves) mira(id, ajuntaFonts(estatF.get(id), l));
      for (const [id, f] of estatF) {
        if (meves.has(id)) continue;
        if (vistes.has(id)) mira(id, ajuntaFonts(f, [[FONT_OFICIAL]]));
        else if (teAltresFonts(f)) mira(id, ajuntaFonts(f, []));   // ja no surt a Lichess, però és en una altra font: es queda
      }
      st.comunitat = st.totesDues = 0;
      for (const l of meves.values()) if (l.length > 1) st.totesDues++; else st.comunitat++;
      st.oficials = vistes.size - st.comunitat - st.totesDues;
      return out;
    },
  };
}

// Es pot fer servir una partida per a «ambit» ("club" = el nostre; "clubs" = també altres clubs)? N'hi ha prou amb una font.
// fitxes: {codi: {us}}, us = "clubs" | "club" | "aclarir" (de moment, només el nostre) | "no" (no s'ha de desar)
export function fontQuePermet(f, fitxes, ambit) {
  const val = { clubs: ["clubs"], club: ["clubs", "club", "aclarir"] }[ambit];
  if (!val) throw new Error("àmbit desconegut: " + ambit);
  const x = llegeixFonts(f).find(y => fitxes[y[0]] && val.includes(fitxes[y[0]].us));
  return x ? x[0] : null;
}
