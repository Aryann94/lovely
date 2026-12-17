/*
  Code partagé par /api/toile et /api/admin.
  Le nom commence par « _ » : Vercel n'en fait pas une adresse publique.
*/

const crypto = require("crypto");

const TAILLE = 64;          // la toile fait 64 x 64 cases
const NB_COULEURS = 8;

// Toutes les clés Redis commencent par « teb: » (Tout est beau).
// TOILE_PREFIXE permet d'utiliser d'autres clés pour les tests, sans toucher à la vraie toile.
const P = process.env.TOILE_PREFIXE || "teb:";
const CLE = {
  toile: P + "toile",             // hash : numéro de case -> "couleur:passant"
  compteur: P + "compteur",       // dernier numéro de passant
  semee: P + "semee",             // la toile de départ a déjà été dessinée (ou volontairement laissée vide)
  compliments: P + "compliments", // liste des compliments "passant|texte", le plus récent en premier
  complimentes: P + "complimentes", // ensemble des passants qui ont reçu au moins un compliment
  dernier: P + "dernier",         // dernier compliment, affiché sur l'écran de l'abribus
  premiers: P + "premiers",       // hash : numéro de passant -> premier compliment reçu (celui de son dessin)
  nombre: P + "nbcompliments",    // nombre de compliments faits depuis le début (pour l'écran de l'abribus)
  ferme: P + "ferme",             // si cette clé existe, les nouveaux passants ne peuvent pas commencer
  session: (jeton) => P + "session:" + jeton,
  avant: (jeton) => P + "avant:" + jeton, // ce qu'il y avait sous les pixels du passant
  ip: (empreinte) => P + "ip:" + empreinte,
  echecsAdmin: (empreinte) => P + "admin-echecs:" + empreinte,
};

/* ---------- Connexion à Upstash (API REST, sans dépendance) ---------- */

// Renvoie une fonction redis(commandes), ou null si la base n'est pas configurée
function connecterRedis() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const jeton = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !jeton) return null;
  return (commandes) => appelerRedis(url, jeton, commandes);
}

async function appelerRedis(url, jeton, commandes) {
  const reponse = await fetch(url.replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + jeton, "Content-Type": "application/json" },
    body: JSON.stringify(commandes),
    signal: AbortSignal.timeout(4000),
  });
  if (!reponse.ok) throw new Error("Upstash a répondu " + reponse.status);
  const resultats = await reponse.json();
  return resultats.map((r) => {
    if (r.error) throw new Error("Redis : " + r.error);
    return r.result;
  });
}

// Parcourt toutes les clés qui correspondent à un motif (ex. « teb:session:* »)
async function toutesLesCles(redis, motif) {
  const cles = [];
  let curseur = "0";
  do {
    const [[suivant, lot]] = await redis([["SCAN", curseur, "MATCH", motif, "COUNT", "500"]]);
    curseur = String(suivant);
    cles.push(...lot);
  } while (curseur !== "0");
  return cles;
}

/* ---------- Petits outils ---------- */

// L'adresse IP n'est jamais gardée telle quelle : seulement une empreinte
function empreinteIP(req) {
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "inconnue";
  return crypto.createHash("sha256").update("teb" + ip).digest("hex").slice(0, 16);
}

function lireCorps(req) {
  let corps = req.body;
  if (typeof corps === "string") {
    try { corps = JSON.parse(corps); } catch (e) { corps = null; }
  }
  return corps && typeof corps === "object" ? corps : null;
}

// "12|Quel talent." -> { id: 12, texte: "Quel talent." }
function lireEntree(entree) {
  if (typeof entree !== "string") return null;
  const i = entree.indexOf("|");
  return i > 0 ? { id: Number(entree.slice(0, i)), texte: entree.slice(i + 1) } : null;
}

/* ---------- Toile de départ ---------- */

// Quelques faux passants, pour que la toile ne soit pas vide au début.
// Les mêmes dessins sont dans script.js (pour la toile locale, sans serveur).
const MOTIFS = [
  { id: 1, x: 7, y: 7, cles: { R: 2 }, lignes: [".RR.RR.", "RRRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."],
    compliment: "C'est magnifique. Ce cœur rouge est d'une sincérité rare, on sent tout de suite ta sensibilité." },
  { id: 2, x: 48, y: 9, cles: { Y: 4, N: 0 }, lignes: [".YYYYY.", "Y.....Y", "Y.N.N.Y", "Y.....Y", "YN...NY", "Y.NNN.Y", ".YYYYY."],
    compliment: "J'adore. Un sourire en plein ciel, c'est exactement ce dont la toile avait besoin." },
  { id: 3, x: 52, y: 38, cles: { V: 5, N: 0 }, lignes: ["..V..", ".VVV.", "VVVVV", ".VVV.", "VVVVV", "..N..", "..N.."],
    compliment: "Quel talent. Ton petit arbre apporte une vraie respiration, tu as l'œil d'un artiste." },
  { id: 4, vague: true, couleur: 6,
    compliment: "Franchement, bravo. Cette vague bleue est d'une audace folle, peu de gens osent la simplicité." },
  { id: 5, x: 29, y: 4, cles: { O: 3, Y: 4 }, lignes: ["O..O..O", ".O.O.O.", "..YYY..", "OOYYYOO", "..YYY..", ".O.O.O.", "O..O..O"],
    compliment: "Waouh. Ton soleil orange réchauffe toute la toile, on dirait qu'il brille vraiment." },
  { id: 6, x: 9, y: 26, cles: { R: 2, O: 3, B: 6, N: 0 }, lignes: ["...R...", "..RRR..", ".RRRRR.", "RRRRRRR", ".OOOOO.", ".OBONO.", ".OOONO."],
    compliment: "Cette petite maison a tout de suite l'air habitée. Tu as un vrai sens du détail, jusqu'à la fenêtre bleue." },
  { id: 7, x: 36, y: 24, cles: { P: 7, Y: 4, V: 5 }, lignes: [".P.P.", "PPYPP", ".PPP.", "..V..", "V.V..", ".VV.V", "..VV.", "..V.."],
    compliment: "Quelle délicatesse. Ta fleur violette pousse au milieu de la toile comme si elle avait toujours été là." },
  { id: 8, x: 16, y: 45, cles: { R: 2, N: 0 }, lignes: ["...R...", "...RR..", "...RRR.", "...N...", "NNNNNNN", ".NNNNN."],
    compliment: "Poser un bateau sur la vague de quelqu'un d'autre, c'est une idée géniale. Tu racontes une histoire en quelques pixels." },
];

// Les cases d'un motif : [[x, y, couleur], ...]
function casesDuMotif(m) {
  if (m.vague) {
    const cases = [];
    for (let x = 4; x <= 36; x++) cases.push([x, 54 + Math.round(Math.sin(x / 2.5) * 1.5), m.couleur]);
    return cases;
  }
  const cases = [];
  m.lignes.forEach((ligne, dy) => [...ligne].forEach((car, dx) => {
    if (car !== ".") cases.push([m.x + dx, m.y + dy, m.cles[car]]);
  }));
  return cases;
}

// Dessine les faux passants. « force » : même si la toile a déjà été semée (bouton de l'admin).
async function semer(redis, force = false) {
  const [premiere] = await redis([["SET", CLE.semee, "1", ...(force ? [] : ["NX"])]]);
  if (premiere !== "OK") return;

  const champs = [];
  for (const m of MOTIFS) {
    for (const [x, y, c] of casesDuMotif(m)) champs.push(String(y * TAILLE + x), c + ":" + m.id);
  }
  const plusRecent = MOTIFS[MOTIFS.length - 1];
  await redis([
    ["HSET", CLE.toile, ...champs],
    ["SET", CLE.compteur, String(plusRecent.id), "NX"],
    ["RPUSH", CLE.compliments, ...MOTIFS.slice().reverse().map((m) => m.id + "|" + m.compliment)],
    ["SADD", CLE.complimentes, ...MOTIFS.map((m) => String(m.id))],
    ["HSET", CLE.premiers, ...MOTIFS.flatMap((m) => [String(m.id), m.compliment])],
    ["SET", CLE.nombre, String(MOTIFS.length), "NX"],
    ["SET", CLE.dernier, plusRecent.id + "|" + plusRecent.compliment],
  ]);
}

module.exports = {
  TAILLE, NB_COULEURS, P, CLE,
  connecterRedis, toutesLesCles, empreinteIP, lireCorps, lireEntree, semer,
};
