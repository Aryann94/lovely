/*
  Fonction serveur Vercel : /api/toile
  ------------------------------------
  La toile commune, partagée par tous les téléphones et l'écran de l'abribus.
  Elle est stockée dans Upstash Redis (variables KV_REST_API_URL et KV_REST_API_TOKEN,
  ajoutées par l'intégration Vercel ; UPSTASH_REDIS_REST_URL / _TOKEN marchent aussi).

  GET  /api/toile                 -> la toile et le dernier compliment
  GET  /api/toile?compliments=1   -> les derniers compliments (pour la révélation)
  POST /api/toile { action: ... } -> commencer, poser, accepter, effacer, compliment

  Le nombre de pixels de chaque passant est compté ici, sur le serveur :
  le navigateur ne peut pas s'en donner plus.
*/

const crypto = require("crypto");

const TAILLE = 32;
const PIXELS_DEPART = 20;
const OFFRES = [10, 5, 3];
const NB_COULEURS = 8;
const DUREE_SESSION = 7200;          // une session de passant expire au bout de 2 heures
const SESSIONS_PAR_IP = 30;          // nombre de sessions qu'une même connexion peut ouvrir en 10 minutes
const LONGUEUR_MAX_COMPLIMENT = 300;

// Toutes les clés Redis commencent par « teb: » (Tout est beau).
// TOILE_PREFIXE permet d'utiliser d'autres clés pour les tests, sans toucher à la vraie toile.
const P = process.env.TOILE_PREFIXE || "teb:";
const CLE = {
  toile: P + "toile",             // hash : numéro de case -> "couleur:passant"
  compteur: P + "compteur",       // dernier numéro de passant
  semee: P + "semee",             // la toile de départ a déjà été dessinée
  compliments: P + "compliments", // liste des compliments "passant|texte", le plus récent en premier
  complimentes: P + "complimentes", // ensemble des passants qui ont reçu au moins un compliment
  dernier: P + "dernier",         // dernier compliment, affiché sur l'écran de l'abribus
  session: (jeton) => P + "session:" + jeton,
  avant: (jeton) => P + "avant:" + jeton, // ce qu'il y avait sous les pixels du passant
  ip: (empreinte) => P + "ip:" + empreinte,
};

/* ---------- Scripts exécutés d'un bloc dans Redis ---------- */

// Pose des pixels en respectant le budget du passant.
// KEYS : session, toile, avant. ARGV : case1, couleur1, case2, couleur2...
const SCRIPT_POSER = `
local id = redis.call('HGET', KEYS[1], 'id')
if not id then return {-1, 0} end
local budget = tonumber(redis.call('HGET', KEYS[1], 'budget'))
local acceptes = 0
for i = 1, #ARGV, 2 do
  if budget <= 0 then break end
  local case = ARGV[i]
  local valeur = ARGV[i + 1] .. ':' .. id
  local precedent = redis.call('HGET', KEYS[2], case)
  if precedent ~= valeur then
    redis.call('HSETNX', KEYS[3], case, precedent or '')
    redis.call('HSET', KEYS[2], case, valeur)
    budget = budget - 1
    acceptes = acceptes + 1
  end
end
redis.call('HSET', KEYS[1], 'budget', budget)
redis.call('HINCRBY', KEYS[1], 'tour', acceptes)
redis.call('EXPIRE', KEYS[3], ${DUREE_SESSION})
return {acceptes, budget}`;

// Accepte l'offre suivante de pixels. KEYS : session. ARGV : les offres (10, 5, 3)
const SCRIPT_ACCEPTER = `
local id = redis.call('HGET', KEYS[1], 'id')
if not id then return {-1, 0} end
local offre = tonumber(redis.call('HGET', KEYS[1], 'offre'))
if offre >= #ARGV then return {0, tonumber(redis.call('HGET', KEYS[1], 'budget'))} end
local budget = redis.call('HINCRBY', KEYS[1], 'budget', tonumber(ARGV[offre + 1]))
redis.call('HINCRBY', KEYS[1], 'offre', 1)
return {1, budget}`;

// Efface les pixels du passant (dessin inapproprié) et remet ce qu'il y avait dessous,
// sauf là où quelqu'un d'autre a dessiné entre-temps. KEYS : session, toile, avant
const SCRIPT_EFFACER = `
local id = redis.call('HGET', KEYS[1], 'id')
if not id then return -1 end
local avant = redis.call('HGETALL', KEYS[3])
local n = 0
for i = 1, #avant, 2 do
  local case, precedent = avant[i], avant[i + 1]
  local actuel = redis.call('HGET', KEYS[2], case)
  if actuel and string.match(actuel, ':(%d+)$') == id then
    if precedent == '' then redis.call('HDEL', KEYS[2], case) else redis.call('HSET', KEYS[2], case, precedent) end
    n = n + 1
  end
end
redis.call('DEL', KEYS[3])
redis.call('HSET', KEYS[1], 'tour', 0)
return n`;

// Enregistre un compliment, seulement si le passant a posé des pixels depuis le dernier.
// KEYS : session, compliments, complimentes, dernier. ARGV : texte
const SCRIPT_COMPLIMENT = `
local id = redis.call('HGET', KEYS[1], 'id')
if not id then return -1 end
if tonumber(redis.call('HGET', KEYS[1], 'tour') or '0') <= 0 then return 0 end
redis.call('HSET', KEYS[1], 'tour', 0)
local entree = id .. '|' .. ARGV[1]
redis.call('LPUSH', KEYS[2], entree)
redis.call('LTRIM', KEYS[2], 0, 99)
redis.call('SADD', KEYS[3], id)
redis.call('SET', KEYS[4], entree)
return 1`;

/* ---------- La fonction ---------- */

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const jeton = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !jeton) {
    // Pas de base : le navigateur garde sa toile locale
    return res.status(503).json({ erreur: "Toile partagée non configurée" });
  }
  const redis = (commandes) => appelerRedis(url, jeton, commandes);

  try {
    if (req.method === "GET") {
      await semerSiBesoin(redis);
      if (req.query && req.query.compliments) return res.status(200).json(await lireCompliments(redis));
      return res.status(200).json(await lireToile(redis));
    }

    if (req.method !== "POST") return res.status(405).json({ erreur: "Méthode non autorisée" });

    let corps = req.body;
    if (typeof corps === "string") {
      try { corps = JSON.parse(corps); } catch (e) { corps = null; }
    }
    if (!corps || typeof corps !== "object") return res.status(400).json({ erreur: "Requête invalide" });

    if (corps.action === "commencer") return await commencer(redis, req, res);

    // Toutes les autres actions demandent le jeton de session reçu à « commencer »
    const session = typeof corps.jeton === "string" && /^[0-9a-f-]{36}$/.test(corps.jeton) ? corps.jeton : null;
    if (!session) return res.status(400).json({ erreur: "Session invalide" });

    switch (corps.action) {
      case "poser": return await poser(redis, session, corps.pixels, res);
      case "accepter": return await accepter(redis, session, res);
      case "effacer": return await effacer(redis, session, res);
      case "compliment": return await compliment(redis, session, corps.texte, res);
      default: return res.status(400).json({ erreur: "Action inconnue" });
    }
  } catch (err) {
    console.error("Toile :", err.message);
    return res.status(502).json({ erreur: "La toile partagée ne répond pas" });
  }
};

/* ---------- Actions ---------- */

// Un nouveau passant arrive : il reçoit un numéro et un jeton de session
async function commencer(redis, req, res) {
  // On limite le nombre de sessions par connexion, sinon on pourrait
  // ouvrir des sessions à l'infini pour avoir plus de pixels.
  // L'adresse IP n'est pas gardée telle quelle : seulement une empreinte, effacée après 10 minutes.
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "inconnue";
  const empreinte = crypto.createHash("sha256").update("teb" + ip).digest("hex").slice(0, 16);
  const [nbSessions] = await redis([["INCR", CLE.ip(empreinte)], ["EXPIRE", CLE.ip(empreinte), "600", "NX"]]);
  if (nbSessions > SESSIONS_PAR_IP) return res.status(429).json({ erreur: "Trop de sessions, réessaie plus tard" });

  await semerSiBesoin(redis);
  const [id] = await redis([["INCR", CLE.compteur]]);
  const session = crypto.randomUUID();
  await redis([
    ["HSET", CLE.session(session), "id", String(id), "budget", String(PIXELS_DEPART), "offre", "0", "tour", "0"],
    ["EXPIRE", CLE.session(session), String(DUREE_SESSION)],
  ]);
  return res.status(200).json({ jeton: session, id, budget: PIXELS_DEPART });
}

// Pose des pixels : [[x, y, couleur], ...]
async function poser(redis, session, pixels, res) {
  if (!Array.isArray(pixels) || pixels.length === 0 || pixels.length > 60) {
    return res.status(400).json({ erreur: "Pixels invalides" });
  }
  const args = [];
  for (const p of pixels) {
    const [x, y, c] = Array.isArray(p) ? p.map(Number) : [];
    if (![x, y, c].every(Number.isInteger) || x < 0 || y < 0 || x >= TAILLE || y >= TAILLE || c < 0 || c >= NB_COULEURS) {
      return res.status(400).json({ erreur: "Pixel invalide" });
    }
    args.push(String(y * TAILLE + x), String(c));
  }
  const [[acceptes, budget]] = await redis([
    ["EVAL", SCRIPT_POSER, "3", CLE.session(session), CLE.toile, CLE.avant(session), ...args],
  ]);
  if (acceptes < 0) return res.status(404).json({ erreur: "Session expirée" });
  return res.status(200).json({ acceptes, budget });
}

async function accepter(redis, session, res) {
  const [[ok, budget]] = await redis([["EVAL", SCRIPT_ACCEPTER, "1", CLE.session(session), ...OFFRES.map(String)]]);
  if (ok < 0) return res.status(404).json({ erreur: "Session expirée" });
  return res.status(200).json({ accepte: ok === 1, budget });
}

async function effacer(redis, session, res) {
  const [n] = await redis([["EVAL", SCRIPT_EFFACER, "3", CLE.session(session), CLE.toile, CLE.avant(session)]]);
  if (n < 0) return res.status(404).json({ erreur: "Session expirée" });
  return res.status(200).json({ effaces: n });
}

async function compliment(redis, session, texte, res) {
  if (typeof texte !== "string" || !texte.trim()) return res.status(400).json({ erreur: "Compliment vide" });
  const propre = texte.replace(/\s+/g, " ").trim().slice(0, LONGUEUR_MAX_COMPLIMENT);
  const [ok] = await redis([
    ["EVAL", SCRIPT_COMPLIMENT, "4", CLE.session(session), CLE.compliments, CLE.complimentes, CLE.dernier, propre],
  ]);
  if (ok < 0) return res.status(404).json({ erreur: "Session expirée" });
  return res.status(200).json({ enregistre: ok === 1 });
}

/* ---------- Lecture ---------- */

async function lireToile(redis) {
  const [cases, dernier] = await redis([["HGETALL", CLE.toile], ["GET", CLE.dernier]]);
  const couleurs = new Array(TAILLE * TAILLE).fill(-1);
  const auteurs = new Array(TAILLE * TAILLE).fill(0);
  for (let i = 0; i < cases.length; i += 2) {
    const n = Number(cases[i]);
    const [c, a] = String(cases[i + 1]).split(":").map(Number);
    if (n >= 0 && n < couleurs.length) { couleurs[n] = c; auteurs[n] = a; }
  }
  return { couleurs, auteurs, dernier: lireEntree(dernier) };
}

async function lireCompliments(redis) {
  const [liste, total] = await redis([["LRANGE", CLE.compliments, "0", "29"], ["SCARD", CLE.complimentes]]);
  return { total, liste: liste.map(lireEntree).filter(Boolean) };
}

// "12|Quel talent." -> { id: 12, texte: "Quel talent." }
function lireEntree(entree) {
  if (typeof entree !== "string") return null;
  const i = entree.indexOf("|");
  return i > 0 ? { id: Number(entree.slice(0, i)), texte: entree.slice(i + 1) } : null;
}

/* ---------- Toile de départ ---------- */

// La première fois, on dessine quelques faux passants pour que la toile ne soit pas vide
async function semerSiBesoin(redis) {
  const [premiere] = await redis([["SET", CLE.semee, "1", "NX"]]);
  if (premiere !== "OK") return;

  const motifs = [
    { id: 1, x: 4, y: 4, cles: { R: 2 }, lignes: [".RR.RR.", "RRRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."],
      compliment: "C'est magnifique. Ce cœur rouge est d'une sincérité rare, on sent tout de suite ta sensibilité." },
    { id: 2, x: 20, y: 5, cles: { Y: 4, N: 0 }, lignes: [".YYYYY.", "Y.....Y", "Y.N.N.Y", "Y.....Y", "YN...NY", "Y.NNN.Y", ".YYYYY."],
      compliment: "J'adore. Un sourire en plein ciel, c'est exactement ce dont la toile avait besoin." },
    { id: 3, x: 24, y: 19, cles: { V: 5, N: 0 }, lignes: ["..V..", ".VVV.", "VVVVV", ".VVV.", "VVVVV", "..N..", "..N.."],
      compliment: "Quel talent. Ton petit arbre apporte une vraie respiration, tu as l'œil d'un artiste." },
  ];
  const champs = [];
  for (const m of motifs) {
    m.lignes.forEach((ligne, dy) => [...ligne].forEach((car, dx) => {
      if (car !== ".") champs.push(String((m.y + dy) * TAILLE + (m.x + dx)), m.cles[car] + ":" + m.id);
    }));
  }
  // Une vague bleue en bas, par le passant n°4
  for (let x = 3; x <= 19; x++) {
    const y = 25 + Math.round(Math.sin(x / 2) * 1.5);
    champs.push(String(y * TAILLE + x), "6:4");
  }
  const vague = "Franchement, bravo. Cette vague bleue est d'une audace folle, peu de gens osent la simplicité.";

  await redis([
    ["HSET", CLE.toile, ...champs],
    ["SET", CLE.compteur, "4", "NX"],
    ["RPUSH", CLE.compliments, "4|" + vague, ...motifs.slice().reverse().map((m) => m.id + "|" + m.compliment)],
    ["SADD", CLE.complimentes, "1", "2", "3", "4"],
    ["SET", CLE.dernier, "4|" + vague],
  ]);
}

/* ---------- Appel à Upstash (API REST, sans dépendance) ---------- */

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
