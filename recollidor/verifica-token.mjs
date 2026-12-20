// Diagnòstic dels tokens (no n'escriu mai el valor): CF_API_TOKEN (és vàlid? quins comptes veu? arriba a la base D1?) i
// LICHESS_TOKEN (Lichess l'accepta? quins permisos té? ha de ser «study:read» i cap altre).
// Repo públic: al registre només hi va si funciona o no (cap nom de compte, cap identificador, cap usuari).
const COMPTE = String(process.env.CF_COMPTE || "").trim(), BASE_D1 = String(process.env.CF_D1 || "").trim();
console.log("CF_COMPTE present:", /^[0-9a-f]{32}$/.test(COMPTE), "· CF_D1 present:", /^[0-9a-f-]{36}$/.test(BASE_D1));
const t = process.env.CF_API_TOKEN || "";
console.log("token present:", !!t, "llargada:", t.length, "espais als extrems:", t !== t.trim());
// només la forma (mai el valor): quins tipus de caràcters hi ha
const tipus = {}; for (const c of t) { const k = /[A-Za-z0-9]/.test(c) ? "alfanum" : c === " " ? "espai" : c === "\n" ? "salt" : c === "\r" ? "retorn" : "altre:" + c.charCodeAt(0); tipus[k] = (tipus[k] || 0) + 1; }
console.log("caràcters:", JSON.stringify(tipus), "comença per «Bearer»:", /^bearer/i.test(t.trim()));
const h = { Authorization: "Bearer " + t.trim() };
const mostra = async (nom, url) => {
  try { const r = await fetch(url, { headers: h }); const j = await r.json(); console.log(nom, r.status, JSON.stringify({ success: j.success, errors: (j.errors || []).map(e => e.code), resultats: Array.isArray(j.result) ? j.result.length : j.result ? 1 : 0, estat: j.result && !Array.isArray(j.result) ? j.result.status : undefined })); }
  catch (e) { console.log(nom, "error", e.message); }
};
await mostra("user/tokens/verify", "https://api.cloudflare.com/client/v4/user/tokens/verify");
await mostra("compte: tokens/verify", `https://api.cloudflare.com/client/v4/accounts/${COMPTE}/tokens/verify`);
await mostra("d1 base", `https://api.cloudflare.com/client/v4/accounts/${COMPTE}/d1/database/${BASE_D1}`);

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
