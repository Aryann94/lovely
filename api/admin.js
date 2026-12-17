/*
  Fonction serveur Vercel : /api/admin
  ------------------------------------
  Les commandes réservées à l'équipe : effacer la toile, effacer le dessin d'un passant,
  supprimer un compliment, fermer la toile aux nouveaux passants.

  Chaque requête doit porter le mot de passe dans l'en-tête « x-mot-de-passe ».
  Le mot de passe est dans la variable d'environnement ADMIN_MOT_DE_PASSE (réglages Vercel) :
  il n'apparaît jamais dans le code envoyé au navigateur.

  POST /api/admin { action: "etat" }                               -> chiffres et compliments
  POST /api/admin { action: "effacer-toile", exemples: true|false } -> toile vide (ou avec les exemples)
  POST /api/admin { action: "effacer-passant", id: 12 }            -> efface les pixels du passant n°12
  POST /api/admin { action: "supprimer-compliment", entree: "12|…" }
  POST /api/admin { action: "fermer", ferme: true|false }
  POST /api/admin { action: "oublier-appareils" }                 -> tous les appareils peuvent redessiner (la toile ne change pas)
*/

const crypto = require("crypto");
const { CLE, P, connecterRedis, toutesLesCles, empreinteIP, lireCorps, lireEntree, semer, jourParis } = require("./_commun");

const ESSAIS_MAX = 10;   // mauvais mots de passe permis par connexion, par quart d'heure

// Efface toutes les cases d'un passant. KEYS : toile. ARGV : numéro du passant
const SCRIPT_EFFACER_PASSANT = `
local cases = redis.call('HGETALL', KEYS[1])
local n = 0
for i = 1, #cases, 2 do
  if string.match(cases[i + 1], ':(%d+)$') == ARGV[1] then
    redis.call('HDEL', KEYS[1], cases[i])
    n = n + 1
  end
end
return n`;

// Supprime un compliment ; si c'était le dernier affiché, on affiche le précédent.
// Si c'était celui attaché au dessin, le dessin n'a plus de compliment.
// KEYS : compliments, dernier, premiers. ARGV : l'entrée exacte "id|texte", le numéro, le texte
const SCRIPT_SUPPRIMER_COMPLIMENT = `
local n = redis.call('LREM', KEYS[1], 1, ARGV[1])
if redis.call('GET', KEYS[2]) == ARGV[1] then
  local precedent = redis.call('LINDEX', KEYS[1], 0)
  if precedent then redis.call('SET', KEYS[2], precedent) else redis.call('DEL', KEYS[2]) end
end
if redis.call('HGET', KEYS[3], ARGV[2]) == ARGV[3] then redis.call('HDEL', KEYS[3], ARGV[2]) end
return n`;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ erreur: "Méthode non autorisée" });

  const attendu = process.env.ADMIN_MOT_DE_PASSE;
  if (!attendu) return res.status(503).json({ erreur: "Admin non configuré : ajoute ADMIN_MOT_DE_PASSE dans Vercel" });
  const redis = connecterRedis();
  if (!redis) return res.status(503).json({ erreur: "Toile partagée non configurée" });

  try {
    // Trop de mauvais mots de passe depuis cette connexion : on bloque un moment
    const cleEchecs = CLE.echecsAdmin(empreinteIP(req));
    const [echecs] = await redis([["GET", cleEchecs]]);
    if (Number(echecs) >= ESSAIS_MAX) {
      return res.status(429).json({ erreur: "Trop d'essais. Réessaie dans un quart d'heure." });
    }
    if (!memeMotDePasse(req.headers["x-mot-de-passe"], attendu)) {
      await redis([["INCR", cleEchecs], ["EXPIRE", cleEchecs, "900", "NX"]]);
      return res.status(401).json({ erreur: "Mot de passe incorrect" });
    }

    const corps = lireCorps(req) || {};
    switch (corps.action) {
      case "etat": return res.status(200).json(await lireEtat(redis));

      case "effacer-toile": {
        // On efface aussi les sessions en cours : les numéros de passant repartent de 1.
        // Les appareils enregistrés pointent vers ces anciens numéros : on les oublie aussi,
        // et tout le monde peut redessiner sur la nouvelle toile.
        const sessions = await toutesLesCles(redis, P + "session:*");
        const avants = await toutesLesCles(redis, P + "avant:*");
        await redis([["DEL", CLE.toile, CLE.compteur, CLE.compliments, CLE.complimentes, CLE.dernier, CLE.premiers, CLE.nombre, CLE.semee, CLE.supprimes, ...sessions, ...avants]]);
        await oublierAppareils(redis);
        if (corps.exemples) await semer(redis, true);
        else await redis([["SET", CLE.semee, "1"]]);   // « déjà semée » : la toile reste vide
        return res.status(200).json(await lireEtat(redis));
      }

      case "effacer-passant": {
        const id = Number(corps.id);
        if (!Number.isInteger(id) || id < 1) return res.status(400).json({ erreur: "Numéro de passant invalide" });
        const [n] = await redis([["EVAL", SCRIPT_EFFACER_PASSANT, "1", CLE.toile, String(id)], ["HDEL", CLE.premiers, String(id)]]);
        return res.status(200).json({ effaces: n });
      }

      case "supprimer-compliment": {
        if (typeof corps.entree !== "string" || !lireEntree(corps.entree)) return res.status(400).json({ erreur: "Compliment invalide" });
        const { id, texte } = lireEntree(corps.entree);
        const [n] = await redis([["EVAL", SCRIPT_SUPPRIMER_COMPLIMENT, "3", CLE.compliments, CLE.dernier, CLE.premiers, corps.entree, String(id), texte]]);
        if (n > 0) await redis([["DECR", CLE.nombre]]);
        return res.status(200).json({ supprimes: n });
      }

      case "fermer": {
        await redis([corps.ferme ? ["SET", CLE.ferme, "1"] : ["DEL", CLE.ferme]]);
        return res.status(200).json({ ferme: Boolean(corps.ferme) });
      }

      case "oublier-appareils": {
        return res.status(200).json({ oublies: await oublierAppareils(redis) });
      }

      default: return res.status(400).json({ erreur: "Action inconnue" });
    }
  } catch (err) {
    console.error("Admin :", err.message);
    return res.status(502).json({ erreur: "La base ne répond pas" });
  }
};

// Compare les mots de passe en temps constant (on ne peut pas deviner les lettres une à une
// en mesurant le temps de réponse)
function memeMotDePasse(recu, attendu) {
  if (typeof recu !== "string" || !recu) return false;
  const a = crypto.createHash("sha256").update(recu).digest();
  const b = crypto.createHash("sha256").update(attendu).digest();
  return crypto.timingSafeEqual(a, b);
}

// Efface les appareils enregistrés : chacun peut redessiner. Renvoie leur nombre.
async function oublierAppareils(redis) {
  const cles = await toutesLesCles(redis, P + "appareil:*");
  for (let i = 0; i < cles.length; i += 500) await redis([["DEL", ...cles.slice(i, i + 500)]]);
  return cles.length;
}

async function lireEtat(redis) {
  const [compteur, nbCases, liste, ferme] = await redis([
    ["GET", CLE.compteur], ["HLEN", CLE.toile], ["LRANGE", CLE.compliments, "0", "99"], ["EXISTS", CLE.ferme],
  ]);
  // Les appareils qui ont déjà dessiné aujourd'hui
  const appareils = await toutesLesCles(redis, P + "appareil:*");
  const jours = appareils.length ? await redis(appareils.map((c) => ["HGET", c, "jour"])) : [];
  return {
    passants: Number(compteur) || 0,
    appareilsDuJour: jours.filter((j) => j === jourParis()).length,
    cases: nbCases,
    ferme: ferme === 1,
    // L'entrée brute sert à supprimer exactement ce compliment
    compliments: liste.map((entree) => ({ entree, ...lireEntree(entree) })).filter((c) => c.texte),
  };
}
