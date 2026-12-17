/*
  Fonction serveur Vercel : /api/toile
  ------------------------------------
  La toile commune, partagée par tous les téléphones et l'écran de l'abribus.
  Elle est stockée dans Upstash Redis (variables KV_REST_API_URL et KV_REST_API_TOKEN,
  ajoutées par l'intégration Vercel ; UPSTASH_REDIS_REST_URL / _TOKEN marchent aussi).

  GET  /api/toile                 -> la toile, le dernier compliment, et « moi » si cet appareil a déjà dessiné aujourd'hui
  GET  /api/toile?compliments=1   -> les 20 derniers compliments et leur nombre total (pour /ecran)
  GET  /api/toile?dessin=12       -> le compliment fait au dessin du passant n°12
  POST /api/toile { action: ... } -> commencer, poser, accepter, effacer, compliment
  POST /api/toile { action: "supprimer" } -> l'appareil retire son dessin du jour (sans jeton : c'est le cookie qui compte)

  Le nombre de pixels de chaque passant est compté ici, sur le serveur :
  le navigateur ne peut pas s'en donner plus.

  Un appareil ne peut commencer qu'un dessin par jour (heure de Paris). L'appareil est reconnu
  par un cookie que le serveur lui donne (voir _commun.js). On ne limite pas par adresse IP :
  sur un même wifi ou une même 4G, beaucoup de gens partagent la même adresse.
*/

const crypto = require("crypto");
const {
  TAILLE, NB_COULEURS, CLE, connecterRedis, empreinteIP, lireCorps, lireEntree, semer,
  lireAppareil, assurerAppareil, jourParis, DUREE_APPAREIL,
} = require("./_commun");

const PIXELS_DEPART = 20;
const OFFRES = [10, 5, 3];
const DUREE_SESSION = 7200;          // une session de passant expire au bout de 2 heures
const SESSIONS_PAR_IP = 20;          // garde-fou contre les abus : 20 nouvelles sessions par adresse IP en 10 minutes
const LONGUEUR_MAX_COMPLIMENT = 300;

/* ---------- Scripts exécutés d'un bloc dans Redis ---------- */

// Un nouveau passant commence, si son appareil n'a pas déjà dessiné aujourd'hui.
// KEYS : appareil, compteur, session.
// ARGV : jour, jeton de session, budget, durée de la session, durée de l'appareil, identifiant d'appareil
const SCRIPT_COMMENCER = `
if redis.call('HGET', KEYS[1], 'jour') == ARGV[1] and redis.call('HGET', KEYS[1], 'dessine') == '1' then
  return {-1, tonumber(redis.call('HGET', KEYS[1], 'passant') or '0')}
end
local id = redis.call('INCR', KEYS[2])
redis.call('HSET', KEYS[3], 'id', id, 'budget', ARGV[3], 'offre', 0, 'tour', 0, 'appareil', ARGV[6])
redis.call('EXPIRE', KEYS[3], ARGV[4])
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'passant', id, 'jour', ARGV[1], 'session', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[5])
return {id, 0}`;

// Pose des pixels en respectant le budget du passant, et seulement depuis son appareil.
// KEYS : session, toile, avant, appareil. ARGV : identifiant d'appareil, jeton, case1, couleur1, case2, couleur2...
const SCRIPT_POSER = `
local id = redis.call('HGET', KEYS[1], 'id')
if not id then return {-1, 0} end
local appareil = redis.call('HGET', KEYS[1], 'appareil')
if appareil and appareil ~= ARGV[1] then return {-2, 0} end
local passage = redis.call('HGET', KEYS[4], 'session')
if passage and (passage ~= ARGV[2] or redis.call('HGET', KEYS[4], 'supprime') == '1') then return {-2, 0} end
local budget = tonumber(redis.call('HGET', KEYS[1], 'budget'))
local acceptes = 0
for i = 3, #ARGV, 2 do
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
-- Le passage du jour ne compte qu'à partir du premier pixel posé
if acceptes > 0 and redis.call('EXISTS', KEYS[4]) == 1 then redis.call('HSET', KEYS[4], 'dessine', '1') end
redis.call('EXPIRE', KEYS[3], ${DUREE_APPAREIL})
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
// Le premier compliment reste attaché à son dessin.
// KEYS : session, compliments, complimentes, dernier, premiers, nombre. ARGV : texte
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
redis.call('HSETNX', KEYS[5], id, ARGV[1])
redis.call('INCR', KEYS[6])
return 1`;

// Le passant supprime son dessin : ce qu'il y avait dessous revient, son compliment n'est plus affiché.
// Le compteur de compliments ne baisse pas (l'IA l'a quand même dit). L'appareil retrouve son passage du jour :
// il peut refaire un dessin.
// KEYS : appareil, session, toile, avant, compliments, dernier, premiers, supprimes. ARGV : numéro du passant
const SCRIPT_SUPPRIMER = `
if redis.call('HGET', KEYS[1], 'supprime') == '1' then return -1 end
local id = ARGV[1]
local function auteur(valeur) return valeur and string.match(valeur, ':(%d+)$') end
local n = 0
-- 1. Ce qu'il y avait sous ses pixels revient (sauf un dessin lui-même supprimé)
local avant = redis.call('HGETALL', KEYS[4])
for i = 1, #avant, 2 do
  local case, precedent = avant[i], avant[i + 1]
  if auteur(redis.call('HGET', KEYS[3], case)) == id then
    local dessous = auteur(precedent)
    if precedent == '' or (dessous and redis.call('SISMEMBER', KEYS[8], dessous) == 1) then
      redis.call('HDEL', KEYS[3], case)
    else
      redis.call('HSET', KEYS[3], case, precedent)
    end
    n = n + 1
  end
end
-- 2. S'il lui reste des cases (dessous oublié), on les vide
local cases = redis.call('HGETALL', KEYS[3])
for i = 1, #cases, 2 do
  if auteur(cases[i + 1]) == id then redis.call('HDEL', KEYS[3], cases[i]); n = n + 1 end
end
redis.call('DEL', KEYS[4])
redis.call('SADD', KEYS[8], id)
-- 3. Son compliment n'est plus affiché (ni dans la bulle, ni sur l'écran de l'abribus)
local debut = id .. '|'
for _, entree in ipairs(redis.call('LRANGE', KEYS[5], 0, -1)) do
  if string.sub(entree, 1, #debut) == debut then redis.call('LREM', KEYS[5], 0, entree) end
end
local dernier = redis.call('GET', KEYS[6])
if dernier and string.sub(dernier, 1, #debut) == debut then
  local precedent = redis.call('LINDEX', KEYS[5], 0)
  if precedent then redis.call('SET', KEYS[6], precedent) else redis.call('DEL', KEYS[6]) end
end
redis.call('HDEL', KEYS[7], id)
-- 4. L'appareil peut redessiner aujourd'hui ; l'ancienne session, elle, ne sert plus
redis.call('HSET', KEYS[1], 'supprime', '1')
redis.call('HDEL', KEYS[1], 'jour')
redis.call('DEL', KEYS[2])
return n`;

/* ---------- La fonction ---------- */

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const redis = connecterRedis();
  if (!redis) {
    // Pas de base : le navigateur garde sa toile locale
    return res.status(503).json({ erreur: "Toile partagée non configurée" });
  }

  try {
    if (req.method === "GET") {
      const appareil = assurerAppareil(req, res);   // à l'arrivée, le navigateur reçoit son identifiant d'appareil
      await semer(redis);
      if (req.query && req.query.compliments) return res.status(200).json(await lireCompliments(redis));
      if (req.query && req.query.dessin) return res.status(200).json(await lireComplimentDuDessin(redis, req.query.dessin));
      return res.status(200).json(await lireToile(redis, appareil));
    }

    if (req.method !== "POST") return res.status(405).json({ erreur: "Méthode non autorisée" });

    const corps = lireCorps(req);
    if (!corps) return res.status(400).json({ erreur: "Requête invalide" });

    if (corps.action === "commencer") return await commencer(redis, req, res);
    if (corps.action === "supprimer") return await supprimer(redis, req, res);

    // Toutes les autres actions demandent le jeton de session reçu à « commencer »
    const session = typeof corps.jeton === "string" && /^[0-9a-f-]{36}$/.test(corps.jeton) ? corps.jeton : null;
    if (!session) return res.status(400).json({ erreur: "Session invalide" });

    switch (corps.action) {
      case "poser": return await poser(redis, req, session, corps.pixels, res);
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
  // L'empreinte de l'adresse IP est effacée après 10 minutes.
  const empreinte = empreinteIP(req);
  const [nbSessions, , ferme] = await redis([
    ["INCR", CLE.ip(empreinte)], ["EXPIRE", CLE.ip(empreinte), "600", "NX"], ["EXISTS", CLE.ferme],
  ]);
  // L'admin a fermé la toile : les passants peuvent regarder, pas dessiner
  if (ferme) return res.status(423).json({ erreur: "La toile est fermée" });
  if (nbSessions > SESSIONS_PAR_IP) return res.status(429).json({ erreur: "Trop de sessions, réessaie plus tard" });

  await semer(redis);
  // Un dessin par appareil et par jour : c'est le serveur qui décide, pas la page
  const appareil = assurerAppareil(req, res);
  const session = crypto.randomUUID();
  const [[id, passant]] = await redis([[
    "EVAL", SCRIPT_COMMENCER, "3", CLE.appareil(appareil), CLE.compteur, CLE.session(session),
    jourParis(), session, String(PIXELS_DEPART), String(DUREE_SESSION), String(DUREE_APPAREIL), appareil,
  ]]);
  if (id < 0) {
    return res.status(409).json({ erreur: "Tu as déjà dessiné aujourd'hui", dejaDessine: true, moi: { id: passant } });
  }
  return res.status(200).json({ jeton: session, id, budget: PIXELS_DEPART });
}

// Pose des pixels : [[x, y, couleur], ...]
async function poser(redis, req, session, pixels, res) {
  const appareil = lireAppareil(req);
  if (!appareil) return res.status(403).json({ erreur: "Appareil inconnu" });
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
    ["EVAL", SCRIPT_POSER, "4", CLE.session(session), CLE.toile, CLE.avant(session), CLE.appareil(appareil), appareil, session, ...args],
  ]);
  if (acceptes === -2) return res.status(403).json({ erreur: "Ce dessin est terminé" });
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

// L'appareil retire son dessin du jour
async function supprimer(redis, req, res) {
  const appareil = lireAppareil(req);
  if (!appareil) return res.status(403).json({ erreur: "Appareil inconnu" });
  const [champs] = await redis([["HGETALL", CLE.appareil(appareil)]]);
  const passage = enObjet(champs);
  if (!passage.passant || !/^[0-9a-f-]{36}$/.test(passage.session || "")) {
    return res.status(404).json({ erreur: "Aucun dessin à supprimer" });
  }
  const [n] = await redis([[
    "EVAL", SCRIPT_SUPPRIMER, "8", CLE.appareil(appareil), CLE.session(passage.session), CLE.toile, CLE.avant(passage.session),
    CLE.compliments, CLE.dernier, CLE.premiers, CLE.supprimes, String(passage.passant),
  ]]);
  return res.status(200).json({ effaces: Math.max(0, n), dejaSupprime: n < 0 });
}

async function compliment(redis, session, texte, res) {
  if (typeof texte !== "string" || !texte.trim()) return res.status(400).json({ erreur: "Compliment vide" });
  const propre = texte.replace(/\s+/g, " ").trim().slice(0, LONGUEUR_MAX_COMPLIMENT);
  const [ok] = await redis([
    ["EVAL", SCRIPT_COMPLIMENT, "6", CLE.session(session), CLE.compliments, CLE.complimentes, CLE.dernier, CLE.premiers, CLE.nombre, propre],
  ]);
  if (ok < 0) return res.status(404).json({ erreur: "Session expirée" });
  return res.status(200).json({ enregistre: ok === 1 });
}

/* ---------- Lecture ---------- */

async function lireToile(redis, appareil) {
  const [cases, dernier, ferme, passage] = await redis([
    ["HGETALL", CLE.toile], ["GET", CLE.dernier], ["EXISTS", CLE.ferme], ["HGETALL", CLE.appareil(appareil)],
  ]);
  const couleurs = new Array(TAILLE * TAILLE).fill(-1);
  const auteurs = new Array(TAILLE * TAILLE).fill(0);
  for (let i = 0; i < cases.length; i += 2) {
    const n = Number(cases[i]);
    const [c, a] = String(cases[i + 1]).split(":").map(Number);
    if (n >= 0 && n < couleurs.length) { couleurs[n] = c; auteurs[n] = a; }
  }
  return { couleurs, auteurs, dernier: lireEntree(dernier), ferme: ferme === 1, moi: passageDuJour(passage) };
}

// Si cet appareil a déjà dessiné aujourd'hui (et n'a pas supprimé son dessin) : { id du passant }. Sinon null.
function passageDuJour(champs) {
  const p = enObjet(champs);
  if (p.jour !== jourParis() || !p.passant || p.dessine !== "1") return null;
  return { id: Number(p.passant) };
}

// Réponse de HGETALL ["a", "1", "b", "2"] -> { a: "1", b: "2" }
function enObjet(champs) {
  const o = {};
  for (let i = 0; i + 1 < (champs || []).length; i += 2) o[champs[i]] = champs[i + 1];
  return o;
}

// Le compliment attaché au dessin d'un passant (null si l'IA ne lui a encore rien dit)
async function lireComplimentDuDessin(redis, valeur) {
  const id = Number(valeur);
  if (!Number.isInteger(id) || id < 1) return { id: null, texte: null };
  const [texte] = await redis([["HGET", CLE.premiers, String(id)]]);
  return { id, texte: texte || null };
}

async function lireCompliments(redis) {
  const [liste, total, nombre] = await redis([
    ["LRANGE", CLE.compliments, "0", "19"], ["SCARD", CLE.complimentes], ["GET", CLE.nombre],
  ]);
  // total : passants complimentés ; nombre : compliments faits ; liste : les 20 derniers, le plus récent d'abord
  return { total, nombre: Number(nombre) || 0, liste: liste.map(lireEntree).filter(Boolean) };
}
