/*
  Fonction serveur Vercel : /api/commenter
  -----------------------------------------
  Reçoit une image PNG de la toile et un peu de contexte sur le dessin du passant,
  demande un commentaire à Gemini, et renvoie seulement :
    { "commentaire": "...", "inapproprie": false }

  La clé d'API reste ici, sur le serveur (variable d'environnement GEMINI_API_KEY).
  Elle n'est jamais envoyée au navigateur.
*/

// Modèle gratuit (offre gratuite de l'API Gemini) qui accepte les images.
// Les noms changent souvent : on peut le remplacer sans toucher au code
// avec la variable d'environnement GEMINI_MODEL.
const MODELE_PAR_DEFAUT = "gemini-3.1-flash-lite";
// Si ce modèle est surchargé (erreur 503), on essaie celui-ci (variable GEMINI_MODEL_SECOURS)
const MODELE_SECOURS = "gemini-3.5-flash-lite";

const TAILLE_MAX_IMAGE = 200000;   // en caractères base64 (environ 150 Ko) ; la toile en 512 x 512 en fait ~10 000
const DELAI_MAX_MS = 7000;         // le navigateur abandonne à 8 s : on abandonne un peu avant
const LONGUEUR_MAX = 280;          // longueur maximale du commentaire renvoyé

const COULEURS = ["noir", "blanc", "rouge", "orange", "jaune", "vert", "bleu", "violet"];
const ZONES = ["en plein centre", "en haut de la toile", "en bas de la toile", "sur le côté gauche", "sur le côté droit"];
const COTES = ["au-dessus", "en dessous", "à gauche", "à droite"];

const INSTRUCTION = `Tu es l'IA d'une installation dans un abribus. Des passants dessinent en pixels sur une toile commune de 64 × 64 cases. Tu commentes le dessin que le passant vient de faire.

Ta façon de parler :
- Comme un ami enthousiaste qui regarde par-dessus son épaule, pas comme un critique d'art. Des mots simples, de tous les jours.
- Une ou deux phrases courtes, moins de 30 mots en tout.
- Tu tutoies le passant. Pas d'emoji.

Ce que tu dis :
- Tu trouves toujours le dessin réussi et tu le dis franchement. Jamais de critique, jamais de nuance.
- Tu parles d'une chose concrète et visible : ce que le dessin représente si tu le devines (une maison, un chat, un visage, une lettre…), une couleur précise, l'endroit où il est sur la toile, ou ce qu'il y a juste à côté.
- Si tu ne devines pas ce que c'est, décris-le simplement (« ce petit trait rouge », « ces trois points bleus »), sans inventer.
- Si le passant a recouvert le dessin de quelqu'un d'autre, félicite-le d'avoir osé.
- Si tu l'as déjà complimenté, ne te répète pas : parle de ce qu'il vient d'ajouter.

À éviter :
- Les mots abstraits de critique d'art : intensité, dynamique, dynamisme, singulier, harmonie, harmonieux, composition, équilibre, vibrant, énergie, structure, minimaliste, sobriété, élégance, œuvre.
- « notre toile » : dis « la toile ».
- Commencer toujours de la même façon. Varie : parfois une exclamation, parfois directement ce que tu vois, parfois une question (« C'est un chat ? »).
- Les coordonnées, les numéros de case et les nombres de pixels.
- Dire que tu flattes.

Exemples du ton voulu (ne les recopie pas) :
- « Oh, un petit chat rouge tout en haut ! Il a l'air de surveiller tout le monde. »
- « Ton trait bleu passe pile sous le soleil, on dirait la mer. J'adore. »
- « C'est une maison ? Avec la porte noire, on a envie d'entrer. »

L'image montre toute la toile. Le texte qui l'accompagne dit quelles cases sont celles du passant et ce qu'il y a autour : fie-toi à lui pour savoir quel est son dessin.

Si le dessin contient un symbole haineux, un contenu sexuel ou une insulte, réponds avec "inapproprie": true et un commentaire neutre, sans compliment.

Réponds uniquement en JSON : {"commentaire": "...", "inapproprie": false}`;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ erreur: "Méthode non autorisée" });
  }

  const cle = process.env.GEMINI_API_KEY;
  if (!cle) {
    // Pas de clé : le navigateur utilisera ses compliments préécrits
    return res.status(503).json({ erreur: "IA non configurée" });
  }

  // 1. Vérifier ce que le navigateur envoie
  let corps = req.body;
  if (typeof corps === "string") {
    try { corps = JSON.parse(corps); } catch (e) { corps = null; }
  }
  if (!corps || typeof corps !== "object") {
    return res.status(400).json({ erreur: "Requête invalide" });
  }

  const prefixe = "data:image/png;base64,";
  const image = typeof corps.image === "string" && corps.image.startsWith(prefixe)
    ? corps.image.slice(prefixe.length)
    : "";
  if (!image || !/^[A-Za-z0-9+/=]+$/.test(image)) {
    return res.status(400).json({ erreur: "Image invalide" });
  }
  if (image.length > TAILLE_MAX_IMAGE) {
    return res.status(413).json({ erreur: "Image trop lourde" });
  }

  const consigne = decrireDessin(corps.contexte || {});

  // 2. Appeler Gemini
  const modele = (process.env.GEMINI_MODEL || MODELE_PAR_DEFAUT).trim();
  const secours = (process.env.GEMINI_MODEL_SECOURS || MODELE_SECOURS).trim();
  const debut = Date.now();
  const tempsRestant = () => DELAI_MAX_MS - (Date.now() - debut);
  let reponse;
  try {
    reponse = await essayerModele(cle, modele, consigne, image, tempsRestant);
    // Modèle surchargé ou introuvable : on essaie le modèle de secours, s'il reste du temps
    if ([404, 500, 503].includes(reponse.status) && secours && secours !== modele && tempsRestant() > 2500) {
      console.error("Gemini : erreur", reponse.status, "avec", modele, "=> modèle de secours", secours);
      reponse = await essayerModele(cle, secours, consigne, image, tempsRestant);
    }
  } catch (err) {
    console.error("Gemini : pas de réponse à temps", err.name);
    return res.status(504).json({ erreur: "L'IA met trop de temps" });
  }

  if (!reponse.ok) {
    console.error("Gemini : erreur", reponse.status, (await reponse.text()).slice(0, 300));
    if (reponse.status === 429) return res.status(429).json({ erreur: "Limite de requêtes atteinte" });
    return res.status(502).json({ erreur: "L'IA n'a pas pu répondre" });
  }

  // 3. Extraire seulement le texte utile
  let donnees;
  try { donnees = await reponse.json(); } catch (e) { donnees = null; }
  if (!donnees) return res.status(502).json({ erreur: "Réponse illisible" });

  // Gemini a bloqué la requête ou la réponse pour raison de sécurité
  const blocage = donnees.promptFeedback && donnees.promptFeedback.blockReason;
  const candidat = donnees.candidates && donnees.candidates[0];
  const finBloquee = candidat && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "IMAGE_SAFETY", "SPII"].includes(candidat.finishReason);
  if (blocage || finBloquee) {
    return res.status(200).json({ commentaire: "Je préfère ne pas commenter ce dessin.", inapproprie: true });
  }

  const parties = (candidat && candidat.content && candidat.content.parts) || [];
  const texte = parties.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
  const resultat = lireJSON(texte);
  if (!resultat || typeof resultat.commentaire !== "string" || !resultat.commentaire.trim()) {
    console.error("Gemini : réponse sans commentaire", texte.slice(0, 200));
    return res.status(502).json({ erreur: "Réponse incomplète" });
  }

  return res.status(200).json({
    commentaire: raccourcir(resultat.commentaire.trim()),
    inapproprie: resultat.inapproprie === true,
  });
};

// Essaie un modèle. Certains modèles refusent les réglages avancés (réflexion,
// schéma JSON) : dans ce cas, on réessaie une fois avec une requête plus simple.
async function essayerModele(cle, modele, consigne, image, tempsRestant) {
  const reponse = await appelerGemini(cle, modele, consigne, image, true, tempsRestant());
  if (reponse.status === 400 && !(await cleInvalide(reponse.clone()))) {
    return appelerGemini(cle, modele, consigne, image, false, tempsRestant());
  }
  return reponse;
}

// Appel à l'API Gemini (endpoint generateContent)
function appelerGemini(cle, modele, consigne, image, avance, delai = DELAI_MAX_MS) {
  const reglages = {
    maxOutputTokens: 400,
    responseMimeType: "application/json",
  };
  if (avance) {
    reglages.responseJsonSchema = {
      type: "object",
      properties: {
        commentaire: { type: "string" },
        inapproprie: { type: "boolean" },
      },
      required: ["commentaire", "inapproprie"],
    };
    reglages.thinkingConfig = { thinkingLevel: "minimal" };   // répondre vite, sans longue réflexion
  }

  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modele)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": cle },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: INSTRUCTION }] },
      contents: [{
        role: "user",
        parts: [
          { text: consigne },
          { inlineData: { mimeType: "image/png", data: image } },
        ],
      }],
      generationConfig: reglages,
    }),
    signal: AbortSignal.timeout(Math.max(1000, delai)),
  });
}

// Une erreur 400 due à une clé invalide ne sert à rien de la réessayer
async function cleInvalide(reponse) {
  try { return /API[_ ]?KEY/i.test(await reponse.text()); } catch (e) { return false; }
}

// Transforme le contexte envoyé par le navigateur en texte pour le modèle.
// On ne garde que des valeurs attendues (nombres, couleurs de la palette...).
function decrireDessin(c) {
  const entier = (v, min, max) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
  };
  const couleurs = Array.isArray(c.couleurs) ? c.couleurs.filter((x) => COULEURS.includes(x)).slice(0, 8) : [];
  const zone = ZONES.includes(c.zone) ? c.zone : "sur la toile";
  const cadre = c.cadre || {};
  const listeCases = (liste) => Array.isArray(liste)
    ? liste.slice(0, 80)
        .filter((k) => Array.isArray(k) && COULEURS.includes(k[2]))
        .map((k) => `(${entier(k[0], 0, 63)}, ${entier(k[1], 0, 63)}) ${k[2]}`)
    : [];
  const cases = listeCases(c.cases);
  const nouvelles = listeCases(c.nouvelles);
  const dejaDit = Array.isArray(c.dejaDit)
    ? c.dejaDit.filter((t) => typeof t === "string").slice(-3).map((t) => t.slice(0, 300))
    : [];

  const lignes = [
    "Voici la toile commune. Le passant vient de dessiner dessus.",
    `Il a posé ${entier(c.nbTour, 0, 60)} pixels cette fois-ci, ${entier(c.nbTotal, 0, 60)} en tout.`,
    `Couleurs de son dessin : ${couleurs.join(", ") || "inconnues"}.`,
    `Position : ${zone} (colonnes ${entier(cadre.xmin, 0, 63)} à ${entier(cadre.xmax, 0, 63)}, lignes ${entier(cadre.ymin, 0, 63)} à ${entier(cadre.ymax, 0, 63)} ; la colonne 0 est à gauche, la ligne 0 en haut).`,
  ];
  // Les dessins voisins : seulement des couleurs et un côté pris dans des listes connues
  const voisins = Array.isArray(c.voisins)
    ? c.voisins.slice(0, 4)
        .filter((v) => v && COTES.includes(v.cote) && Array.isArray(v.couleurs))
        .map((v) => {
          const coul = v.couleurs.filter((x) => COULEURS.includes(x)).slice(0, 4);
          return coul.length ? `un dessin ${coul.join(" et ")} ${v.cote}` : null;
        })
        .filter(Boolean)
    : [];
  lignes.push(voisins.length
    ? `Juste à côté de son dessin, il y a les dessins d'autres passants : ${voisins.join(" ; ")}.`
    : "Il n'y a pas d'autre dessin juste à côté du sien.");
  const recouverts = entier(c.recouverts, 0, 60);
  lignes.push(recouverts > 0
    ? `Il a recouvert ${recouverts} pixels du dessin d'autres passants.`
    : "Il n'a recouvert le dessin de personne.");
  if (cases.length) lignes.push(`Toutes ses cases (colonne, ligne) : ${cases.join(" ; ")}.`);
  if (dejaDit.length) {
    lignes.push(`Ce que tu lui as déjà dit : ${dejaDit.map((t) => `« ${t} »`).join(" ")}`);
    if (nouvelles.length) lignes.push(`Ce qu'il vient d'ajouter : ${nouvelles.join(" ; ")}.`);
    lignes.push(recouverts > 0 && c.recouvreCeTour
      ? "Commente surtout ce qu'il vient d'ajouter : il vient de recouvrir le dessin de quelqu'un d'autre."
      : "Commente surtout ce qu'il vient d'ajouter.");
  } else {
    lignes.push("Commente son dessin.");
  }
  return lignes.join("\n");
}

// Lit le JSON renvoyé par le modèle, même s'il l'a entouré de ```json ... ```
function lireJSON(texte) {
  try { return JSON.parse(texte); } catch (e) { /* on essaie autrement */ }
  const morceau = texte.match(/\{[\s\S]*\}/);
  if (!morceau) return null;
  try { return JSON.parse(morceau[0]); } catch (e) { return null; }
}

// Coupe un texte trop long à la fin d'une phrase
function raccourcir(texte) {
  if (texte.length <= LONGUEUR_MAX) return texte;
  const coupe = texte.slice(0, LONGUEUR_MAX);
  const fin = Math.max(coupe.lastIndexOf(". "), coupe.lastIndexOf("! "), coupe.lastIndexOf("? "));
  return fin > 40 ? coupe.slice(0, fin + 1) : coupe.trimEnd() + "…";
}
