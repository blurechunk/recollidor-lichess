// Diagnòstic dels accessos (no n'escriu mai el valor): la base (la porta respon amb la identificació d'aquesta execució?) i
// LICHESS_TOKEN (Lichess l'accepta? quins permisos té? ha de ser «study:read» i cap altre).
// Repo públic: al registre només hi va si funciona o no (cap adreça, cap identificador, cap usuari).
import { d1, teAcces } from "./d1.mjs";
console.log("PORTA present:", !!String(process.env.PORTA || "").trim(), "· identificació de GitHub disponible:", !!process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
if (teAcces()) {
  try { const db = d1(); await db.llegeix(["m:li"]); console.log("base: hi arriba (identificacions demanades: " + db.stats.identificacions + ")"); }
  catch (e) { console.log("base: NO hi arriba:", e.message); process.exitCode = 1; }
} else { console.log("base: NO hi ha accés"); process.exitCode = 1; }

// Lichess: /api/account amb el token; la capçalera X-OAuth-Scopes diu els permisos del token
{
  const lt = String(process.env.LICHESS_TOKEN || "").trim();
  if (!lt) console.log("Lichess: sense LICHESS_TOKEN (el recol·lector anirà sense token)");
  else {
    try {
      const r = await fetch("https://lichess.org/api/account", { headers: { Authorization: "Bearer " + lt, Accept: "application/json" } });
      const j = await r.json().catch(() => null);
      const permisos = r.headers.get("x-oauth-scopes") || "";
      console.log("Lichess:", r.status, "compte:", j && j.id ? "sí" : "no", "permisos:", JSON.stringify(permisos));
      if (r.status === 200 && !/study:read/.test(permisos)) console.log("Lichess: AVÍS: el token no té «study:read» (les fitxes i els PGN el rebutjaran i aniran sense token)");
      const altres = permisos.split(",").map(x => x.trim()).filter(x => x && x !== "study:read");
      if (altres.length) console.log("Lichess: AVÍS: el token té permisos que no calen:", altres.join(", "), "— millor fer-ne un de nou només amb «study:read»");
    } catch (e) { console.log("Lichess: error", e.message); }
  }
}
