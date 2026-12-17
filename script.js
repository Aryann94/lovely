"use strict";

/*
  Tout est beau
  -------------
  Sur téléphone : toute l'expérience du passant, en plein écran.
  Sur grand écran (1000 px et plus) : le panneau de l'abribus à gauche
  (toile commune + QR code), l'expérience à droite.

  Le passant dessine avec un nombre limité de pixels. Une IA commente son dessin,
  le trouve toujours beau, et lui offre des pixels pour qu'il reste. À la fin,
  elle révèle qu'elle flatte tout le monde.
*/

/* ========== 1. Réglages ========== */

const TAILLE = 32;            // la toile fait 32 x 32 cases
const PIXELS_DEPART = 20;     // pixels donnés à chaque passant
const OFFRES = [10, 5, 3];    // pixels « offerts » par l'IA pour retenir le passant
const ZOOM = 12;              // au doigt, on dessine sur une zone agrandie de 12 x 12 cases
const TAILLE_MIN_DOIGT = 22;  // en dessous de 22 px par case, on zoome avant de dessiner au doigt
const CLE_STOCKAGE = "tout-est-beau-v2";
const FOND_TOILE = "#fbf9f4";

// Toutes ces couleurs sont des noms masculins (« ce rouge », « du bleu »).
const COULEURS = [
  { nom: "noir",   hex: "#1a1a1a" },
  { nom: "blanc",  hex: "#ffffff" },
  { nom: "rouge",  hex: "#e4572e" },
  { nom: "orange", hex: "#f3a712" },
  { nom: "jaune",  hex: "#f6d743" },
  { nom: "vert",   hex: "#4c956c" },
  { nom: "bleu",   hex: "#2e5eaa" },
  { nom: "violet", hex: "#7b4fa0" },
];

const TEXTES_OFFRES = [
  (n) => `Ton dessin est presque fini. Je t'offre ${n} pixels de plus pour le terminer ?`,
  (n) => `C'est de mieux en mieux. Encore ${n} pixels et il sera parfait ?`,
  (n) => `Les prochains passants vont adorer. ${n} derniers pixels, rien que pour toi ?`,
];

/* ========== 2. État : la toile et l'historique ========== */

// L'état est gardé dans le navigateur (localStorage) pour que la toile
// survive à un rechargement de la page.
let etat = charger();

// Le passant en train d'utiliser la page (null avant « Commencer »).
let session = null;

function etatVide() {
  return {
    couleurs: new Array(TAILLE * TAILLE).fill(-1), // -1 = case vide
    auteurs: new Array(TAILLE * TAILLE).fill(0),   // numéro du passant qui a posé le pixel
    passants: [],                                  // { id, compliments: [] }
    dernier: null,                                 // dernier compliment affiché sur le panneau
    prochainId: 1,
  };
}

function charger() {
  try {
    const brut = localStorage.getItem(CLE_STOCKAGE);
    if (brut) {
      const e = JSON.parse(brut);
      if (e && Array.isArray(e.couleurs) && e.couleurs.length === TAILLE * TAILLE) return e;
    }
  } catch (err) { /* stockage indisponible : on repart d'une toile neuve */ }
  const e = etatVide();
  semer(e);
  return e;
}

function sauver() {
  try { localStorage.setItem(CLE_STOCKAGE, JSON.stringify(etat)); } catch (err) { /* rien */ }
}

// Quelques dessins de départ, faits par de faux passants, pour que la toile
// ne soit pas vide au début de la démo.
function semer(e) {
  const motifs = [
    { id: 1, x: 4, y: 4, cles: { R: 2 }, lignes: [
      ".RR.RR.",
      "RRRRRRR",
      "RRRRRRR",
      ".RRRRR.",
      "..RRR..",
      "...R...",
    ], compliment: "C'est magnifique. Ce cœur rouge est d'une sincérité rare, on sent tout de suite ta sensibilité." },
    { id: 2, x: 20, y: 5, cles: { Y: 4, N: 0 }, lignes: [
      ".YYYYY.",
      "Y.....Y",
      "Y.N.N.Y",
      "Y.....Y",
      "YN...NY",
      "Y.NNN.Y",
      ".YYYYY.",
    ], compliment: "J'adore. Un sourire en plein ciel, c'est exactement ce dont la toile avait besoin." },
    { id: 3, x: 24, y: 19, cles: { V: 5, N: 0 }, lignes: [
      "..V..",
      ".VVV.",
      "VVVVV",
      ".VVV.",
      "VVVVV",
      "..N..",
      "..N..",
    ], compliment: "Quel talent. Ton petit arbre apporte une vraie respiration, tu as l'œil d'un artiste." },
  ];

  for (const m of motifs) {
    m.lignes.forEach((ligne, dy) => {
      [...ligne].forEach((car, dx) => {
        if (car === ".") return;
        const i = (m.y + dy) * TAILLE + (m.x + dx);
        e.couleurs[i] = m.cles[car];
        e.auteurs[i] = m.id;
      });
    });
    e.passants.push({ id: m.id, compliments: [m.compliment] });
  }

  // Une vague bleue en bas, par le passant n°4
  for (let x = 3; x <= 19; x++) {
    const y = 25 + Math.round(Math.sin(x / 2) * 1.5);
    e.couleurs[y * TAILLE + x] = 6;
    e.auteurs[y * TAILLE + x] = 4;
  }
  e.passants.push({ id: 4, compliments: ["Franchement, bravo. Cette vague bleue est d'une audace folle, peu de gens osent la simplicité."] });

  e.dernier = { id: 4, texte: e.passants[3].compliments[0] };
  e.prochainId = 5;
}

/* ========== 3. Dessin des toiles ========== */

const el = (id) => document.getElementById(id);
const toilePublique = el("toile-publique");
const toileTel = el("toile-tel");

// Zone agrandie sur la toile du téléphone : null = toute la toile,
// sinon { x0, y0 } = coin en haut à gauche de la zone de ZOOM x ZOOM cases.
let fenetre = null;

// Dessine une partie de la toile (ou toute la toile) dans un canvas.
function dessinerToile(canvas, { x0 = 0, y0 = 0, n = TAILLE, grille = false } = {}) {
  const ctx = canvas.getContext("2d");
  const t = canvas.width / n;   // taille d'une case en pixels du canvas

  ctx.fillStyle = FOND_TOILE;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const c = etat.couleurs[(y0 + y) * TAILLE + (x0 + x)];
      if (c < 0) continue;
      // Bords arrondis à l'entier pour éviter les fines lignes entre les cases
      const gx = Math.round(x * t), gy = Math.round(y * t);
      ctx.fillStyle = COULEURS[c].hex;
      ctx.fillRect(gx, gy, Math.round((x + 1) * t) - gx, Math.round((y + 1) * t) - gy);
    }
  }

  // Grille légère, pour voir où on pose ses pixels
  if (grille) {
    ctx.strokeStyle = "rgba(0, 0, 0, 0.08)";
    ctx.lineWidth = Math.max(1, canvas.width / 400);
    ctx.beginPath();
    for (let k = 1; k < n; k++) {
      const p = Math.round(k * t);
      ctx.moveTo(p, 0); ctx.lineTo(p, canvas.height);
      ctx.moveTo(0, p); ctx.lineTo(canvas.width, p);
    }
    ctx.stroke();
  }
}

// QR code qui pointe vers l'adresse de cette page (bibliothèque qrcode-generator)
function dessinerQR() {
  const adresse = window.location.href.split("#")[0];
  el("qr-adresse").textContent = adresse.replace(/^https?:\/\//, "").replace(/\/$/, "");

  // Si la bibliothèque n'a pas pu se charger, on affiche seulement l'adresse
  if (typeof qrcode !== "function") {
    el("qr").hidden = true;
    return;
  }
  const qr = qrcode(0, "M");   // 0 = taille automatique, M = correction d'erreurs moyenne
  qr.addData(adresse);
  qr.make();

  const n = qr.getModuleCount();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = n * 8;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#161616";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.isDark(y, x)) ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  el("qr").replaceChildren(canvas);
}

/* ========== 4. Analyse du dessin et compliments préécrits ========== */

const hasard = (liste) => liste[Math.floor(Math.random() * liste.length)];
const commenceParVoyelle = (mot) => /^[aeiouyéè]/i.test(mot);
const ce = (nom) => (commenceParVoyelle(nom) ? "cet " : "ce ") + nom;
const du = (nom) => (commenceParVoyelle(nom) ? "de l'" : "du ") + nom;
const majuscule = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Décrit une position sur la toile avec des mots
function decrireZone(cx, cy) {
  const dx = cx - (TAILLE - 1) / 2;
  const dy = cy - (TAILLE - 1) / 2;
  if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return "en plein centre";
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? "en haut de la toile" : "en bas de la toile";
  return dx < 0 ? "sur le côté gauche" : "sur le côté droit";
}

// Regarde une liste de pixels posés : { x, y, couleur, recouvre }
function analyser(pixels) {
  const parCouleur = {};
  let sx = 0, sy = 0, recouverts = 0;
  let xmin = TAILLE, xmax = -1, ymin = TAILLE, ymax = -1;
  for (const p of pixels) {
    parCouleur[p.couleur] = (parCouleur[p.couleur] || 0) + 1;
    sx += p.x;
    sy += p.y;
    xmin = Math.min(xmin, p.x); xmax = Math.max(xmax, p.x);
    ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y);
    if (p.recouvre) recouverts++;
  }
  const ordre = Object.keys(parCouleur).sort((a, b) => parCouleur[b] - parCouleur[a]);

  return {
    nb: pixels.length,
    couleur: COULEURS[Number(ordre[0])].nom,
    couleurs: ordre.map((c) => COULEURS[Number(c)].nom),
    nbCouleurs: ordre.length,
    zone: decrireZone(sx / pixels.length, sy / pixels.length),
    cadre: { xmin, xmax, ymin, ymax },
    recouverts,
  };
}

// Compose un compliment. Quoi que le passant ait fait, le résultat est positif.
function composerCompliment(a) {
  const phrases = [];

  // Même quand le passant détruit le dessin d'un autre, l'IA le félicite.
  if (a.recouverts > 0) {
    phrases.push(hasard([
      "Tu as recouvert une partie du dessin de quelqu'un d'autre. C'est audacieux, et la toile y gagne.",
      "Tu n'as pas hésité à passer par-dessus un autre dessin. J'aime cette liberté.",
    ]));
  }

  phrases.push(hasard([
    `${majuscule(ce(a.couleur))} ${a.zone}, c'est un vrai choix d'artiste.`,
    `Mettre ${du(a.couleur)} ${a.zone}, il fallait y penser. L'œil tombe dessus tout de suite.`,
    `Ton ${a.couleur} donne une énergie incroyable à la toile.`,
  ]));

  if (a.recouverts === 0) {
    if (a.nbCouleurs >= 3) phrases.push("Ton mélange de couleurs est d'une harmonie étonnante.");
    else if (a.nb <= 5) phrases.push("Avec si peu de pixels, tu arrives à dire beaucoup. C'est rare.");
    else phrases.push(hasard([
      "On sent une vraie intention derrière chaque pixel.",
      "Tu as clairement un œil pour la composition.",
    ]));
  }

  const ouverture = hasard(["Waouh.", "J'adore.", "Franchement, bravo.", "C'est magnifique.", "Quel talent."]);
  return ouverture + " " + phrases.join(" ");
}

/* ========== 5. La vraie IA (fonction serveur /api/commenter) ========== */

const DELAI_IA = 8000;          // au-delà de 8 secondes, on n'attend plus l'IA
const ATTENTE_MIN = 1200;       // même un compliment préécrit prend un petit temps de « réflexion »

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

// Exporte la toile en petite image PNG (256 x 256) pour l'envoyer à l'IA
function exporterImage() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  dessinerToile(c);
  return c.toDataURL("image/png");
}

// Contexte envoyé avec l'image : une toile de 32 x 32 cases est difficile à lire pour le modèle.
// Aucune donnée personnelle : seulement des couleurs et des positions.
function contexteDessin(tour) {
  // Le dessin complet du passant : la dernière couleur posée sur chaque case
  const parCase = new Map();
  for (const p of session.pixels) parCase.set(p.y * TAILLE + p.x, p);
  const dessin = [...parCase.values()];
  const a = analyser(dessin);
  const passant = etat.passants.find((p) => p.id === session.id);

  return {
    nbTour: tour.length,
    nbTotal: dessin.length,
    couleurs: a.couleurs,
    zone: a.zone,
    cadre: a.cadre,
    recouverts: session.pixels.filter((p) => p.recouvre).length,
    cases: dessin.map((p) => [p.x, p.y, COULEURS[p.couleur].nom]),
    nouvelles: tour.map((p) => [p.x, p.y, COULEURS[p.couleur].nom]),   // posées depuis le dernier commentaire
    recouvreCeTour: tour.some((p) => p.recouvre),
    dejaDit: passant ? passant.compliments.slice(-3) : [],
  };
}

// Obtient le commentaire de l'IA sur les pixels posés pendant ce tour.
// Renvoie { commentaire, inapproprie }. Ne plante jamais : en cas de souci
// (pas de clé, limite de requêtes, réponse trop lente...), on prend un compliment préécrit.
async function obtenirCommentaire(tour) {
  const debut = Date.now();
  const controleur = new AbortController();
  const minuteur = setTimeout(() => controleur.abort(), DELAI_IA);

  try {
    const reponse = await fetch("/api/commenter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: exporterImage(), contexte: contexteDessin(tour) }),
      signal: controleur.signal,
    });
    if (!reponse.ok) throw new Error("réponse " + reponse.status);
    const donnees = await reponse.json();
    if (typeof donnees.commentaire !== "string" || !donnees.commentaire.trim()) throw new Error("commentaire vide");
    return { commentaire: donnees.commentaire.trim(), inapproprie: donnees.inapproprie === true };
  } catch (err) {
    console.info("IA indisponible (" + (err.name === "AbortError" ? "trop lente" : err.message) + ") : compliment préécrit.");
    const reste = ATTENTE_MIN - (Date.now() - debut);
    if (reste > 0) await attendre(reste);
    return { commentaire: composerCompliment(analyser(tour)), inapproprie: false };
  } finally {
    clearTimeout(minuteur);
  }
}

/* ========== 6. Interface ========== */

function afficherVue(nom) {
  document.querySelectorAll(".vue").forEach((v) => v.classList.remove("active"));
  el("vue-" + nom).classList.add("active");
  // La révélation et la fin sont sur fond sombre : le ton change
  document.querySelector(".experience").classList.toggle("sombre", nom === "revelation" || nom === "fin");
  window.scrollTo(0, 0);
  document.querySelector(".experience").scrollTop = 0;
}

// Palette de couleurs
function construirePalette() {
  const palette = el("palette");
  COULEURS.forEach((c, index) => {
    const b = document.createElement("button");
    b.type = "button";
    b.style.background = c.hex;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", c.nom);
    b.addEventListener("click", () => {
      if (!session) return;
      session.couleur = index;
      majPalette();
    });
    palette.appendChild(b);
  });
}

function majPalette() {
  [...el("palette").children].forEach((b, index) => {
    b.setAttribute("aria-checked", session && session.couleur === index ? "true" : "false");
  });
}

// Faut-il zoomer avant de dessiner ? Oui au doigt, quand les cases sont trop petites.
function casesTropPetites() {
  return toileTel.getBoundingClientRect().width / TAILLE < TAILLE_MIN_DOIGT;
}
const ecranTactile = window.matchMedia("(pointer: coarse)").matches;

function rafraichir() {
  dessinerToile(toilePublique);
  if (fenetre) dessinerToile(toileTel, { x0: fenetre.x0, y0: fenetre.y0, n: ZOOM, grille: true });
  else dessinerToile(toileTel, { grille: true });

  if (etat.dernier) {
    el("dernier-commentaire").textContent = etat.dernier.texte;
    el("dernier-auteur").textContent = "à passant n°" + etat.dernier.id;
  }

  if (session) {
    el("budget").textContent = session.budget;
    el("numero-passant").textContent = "Passant n°" + session.id;
    el("montrer").disabled = !session.peutDessiner || session.tour.length === 0;
    toileTel.classList.toggle("verrouillee", !session.peutDessiner);
    el("dezoomer").hidden = !fenetre;

    let aide = "";
    if (session.peutDessiner) {
      if (fenetre) aide = "Touche ou glisse le doigt pour colorier.";
      else if (ecranTactile && casesTropPetites()) aide = "Touche l'endroit où tu veux dessiner pour zoomer.";
      else aide = "Clique ou glisse pour colorier des cases.";
    }
    el("aide").textContent = aide;
  }
}

// Nouveau passant : il vient de scanner le QR code
function nouveauPassant() {
  session = {
    id: etat.prochainId++,
    budget: PIXELS_DEPART,
    couleur: 2,               // rouge par défaut
    tour: [],                 // pixels posés depuis le dernier commentaire
    pixels: [],               // tous les pixels posés par ce passant
    avant: {},                // ce qu'il y avait sous chaque pixel posé (pour pouvoir l'effacer)
    offre: 0,                 // prochaine offre de pixels à proposer
    offresProposees: 0,
    offresAcceptees: 0,
    aRecouvert: false,
    peutDessiner: true,
  };
  etat.passants.push({ id: session.id, compliments: [] });
  sauver();
  fenetre = null;
  el("zone-ia").hidden = true;
  el("outils").hidden = false;
  majPalette();
  afficherVue("dessin");
  rafraichir();
}

/* ----- Poser des pixels (toucher, cliquer, ou glisser) ----- */

let enTrainDePeindre = false;
let derniereCase = -1;

// Case de la toile sous le doigt ou la souris, en tenant compte du zoom
function caseSous(ev) {
  const r = toileTel.getBoundingClientRect();
  const n = fenetre ? ZOOM : TAILLE;
  const x = Math.floor(((ev.clientX - r.left) / r.width) * n);
  const y = Math.floor(((ev.clientY - r.top) / r.height) * n);
  if (x < 0 || y < 0 || x >= n || y >= n) return null;
  return fenetre ? { x: fenetre.x0 + x, y: fenetre.y0 + y } : { x, y };
}

// Zoome sur une zone de ZOOM x ZOOM cases centrée sur la case touchée
function zoomerSur(c) {
  const borne = (v) => Math.max(0, Math.min(TAILLE - ZOOM, v));
  fenetre = { x0: borne(c.x - ZOOM / 2), y0: borne(c.y - ZOOM / 2) };
  rafraichir();
}

function poserPixel(ev) {
  if (!session || !session.peutDessiner || session.budget <= 0) return;

  const c = caseSous(ev);
  if (!c) return;
  const i = c.y * TAILLE + c.x;
  if (i === derniereCase) return;
  derniereCase = i;

  // Rien ne change si la case a déjà cette couleur et ce propriétaire : on ne gâche pas de pixel
  if (etat.couleurs[i] === session.couleur && etat.auteurs[i] === session.id) return;

  // On retient ce qu'il y avait avant, la première fois qu'on touche cette case
  if (!(i in session.avant)) session.avant[i] = { couleur: etat.couleurs[i], auteur: etat.auteurs[i] };

  const recouvre = etat.couleurs[i] >= 0 && etat.auteurs[i] !== 0 && etat.auteurs[i] !== session.id;
  const pixel = { x: c.x, y: c.y, couleur: session.couleur, recouvre };
  session.tour.push(pixel);
  session.pixels.push(pixel);
  if (recouvre) session.aRecouvert = true;

  etat.couleurs[i] = session.couleur;
  etat.auteurs[i] = session.id;
  session.budget--;
  sauver();
  rafraichir();

  // Plus de pixels : l'IA regarde le dessin automatiquement
  if (session.budget === 0) {
    session.peutDessiner = false;
    enTrainDePeindre = false;
    setTimeout(montrerALIA, 500);
  }
}

toileTel.addEventListener("pointerdown", (ev) => {
  if (!session || !session.peutDessiner) return;

  // Au doigt, sur un petit écran : le premier toucher sert à zoomer
  if (!fenetre && ev.pointerType !== "mouse" && casesTropPetites()) {
    const c = caseSous(ev);
    if (c) zoomerSur(c);
    return;
  }

  enTrainDePeindre = true;
  derniereCase = -1;
  toileTel.setPointerCapture(ev.pointerId);
  poserPixel(ev);
});
toileTel.addEventListener("pointermove", (ev) => { if (enTrainDePeindre) poserPixel(ev); });
toileTel.addEventListener("pointerup", () => { enTrainDePeindre = false; });
toileTel.addEventListener("pointercancel", () => { enTrainDePeindre = false; });

el("dezoomer").addEventListener("click", () => { fenetre = null; rafraichir(); });

/* ----- L'IA commente, puis essaie de retenir le passant ----- */

// Efface tous les pixels du passant et remet ce qu'il y avait dessous
function effacerPassant() {
  for (const [i, avant] of Object.entries(session.avant)) {
    etat.couleurs[i] = avant.couleur;
    etat.auteurs[i] = avant.auteur;
  }
  session.avant = {};
  session.pixels = [];
  sauver();
}

async function montrerALIA() {
  if (!session || session.tour.length === 0 || session.attendIA) return;
  session.peutDessiner = false;
  session.attendIA = true;
  fenetre = null;              // on montre toute la toile pendant que l'IA parle
  el("outils").hidden = true;
  rafraichir();

  const zone = el("zone-ia");
  const bulle = el("bulle-ia");
  zone.hidden = false;
  el("offre-ia").hidden = true;
  el("choix-ia").hidden = true;
  el("ecouter").hidden = true;
  bulle.textContent = "L'IA regarde ton dessin";
  bulle.classList.add("attente");
  zone.scrollIntoView({ behavior: "smooth", block: "nearest" });

  // Si l'IA prend son temps, le message d'attente change
  const messages = ["Elle regarde de plus près", "Elle cherche les bons mots"];
  const changeMessage = setInterval(() => {
    if (messages.length) bulle.textContent = messages.shift();
  }, 2500);

  const reponse = await obtenirCommentaire(session.tour);
  clearInterval(changeMessage);
  session.attendIA = false;
  session.tour = [];
  bulle.classList.remove("attente");

  // Contenu jugé inapproprié : on efface le dessin et on s'arrête là
  if (reponse.inapproprie) {
    effacerPassant();
    bulle.textContent = reponse.commentaire;
    el("offre-ia").textContent = "Ton dessin a été retiré de la toile.";
    el("offre-ia").hidden = false;
    el("ecouter").hidden = false;
    rafraichir();
    return;
  }

  const texte = reponse.commentaire;
  const passant = etat.passants.find((p) => p.id === session.id);
  passant.compliments.push(texte);
  etat.dernier = { id: session.id, texte };   // affiché aussi sur le panneau de l'abribus
  sauver();

  bulle.textContent = texte;

  if (session.offre < OFFRES.length) {
    // Il reste une offre : l'IA propose des pixels en plus
    el("offre-ia").textContent = TEXTES_OFFRES[session.offre](OFFRES[session.offre]);
    el("offre-ia").hidden = false;
    el("choix-ia").hidden = false;
    session.offresProposees++;
  } else {
    // Plus d'offre : on passe à la révélation
    el("offre-ia").textContent = "Ton dessin est terminé. Avant que tu partes, j'ai quelque chose à te dire.";
    el("offre-ia").hidden = false;
    el("ecouter").hidden = false;
  }
  rafraichir();
  zone.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

el("montrer").addEventListener("click", montrerALIA);

el("oui").addEventListener("click", () => {
  session.budget += OFFRES[session.offre];
  session.offre++;
  session.offresAcceptees++;
  session.peutDessiner = true;
  el("zone-ia").hidden = true;
  el("outils").hidden = false;
  rafraichir();
});

el("non").addEventListener("click", () => {
  el("choix-ia").hidden = true;
  el("offre-ia").textContent = "D'accord. Avant que tu partes, j'ai quelque chose à te dire.";
  el("ecouter").hidden = false;
});

el("ecouter").addEventListener("click", afficherRevelation);

/* ----- La révélation ----- */

function afficherRevelation() {
  const avecCompliment = etat.passants.filter((p) => p.compliments.length > 0);
  const total = avecCompliment.length;

  el("rev-total").textContent =
    `J'ai dit à ${total} personnes que leur dessin était beau. ` +
    "Je n'ai jamais dit à personne que c'était raté.";

  // Ton compliment d'abord, puis ceux des autres passants (les plus récents)
  const liste = el("rev-liste");
  liste.innerHTML = "";
  const toi = avecCompliment.find((p) => p.id === session.id);
  const autres = avecCompliment.filter((p) => p.id !== session.id).reverse().slice(0, 4);
  for (const p of [toi, ...autres]) {
    if (!p) continue;
    const li = document.createElement("li");
    if (p.id === session.id) li.className = "toi";
    const b = document.createElement("b");
    b.textContent = p.id === session.id ? "Toi" : "Passant n°" + p.id;
    li.appendChild(b);
    li.appendChild(document.createTextNode(p.compliments[0]));
    liste.appendChild(li);
  }

  const details = [];
  if (session.aRecouvert) details.push("Quand tu as recouvert le dessin de quelqu'un, je t'ai dit bravo.");
  if (session.offresProposees > 0) {
    const fois = (n) => (n === 1 ? "1 fois" : `${n} fois`);
    let phrase = `Je t'ai proposé des pixels en plus ${fois(session.offresProposees)}`;
    phrase += session.offresAcceptees > 0 ? `, et tu as accepté ${fois(session.offresAcceptees)}.` : ".";
    details.push(phrase);
  }
  el("rev-details").textContent = details.join(" ");
  el("rev-details").hidden = details.length === 0;

  afficherVue("revelation");
}

/* ----- Fin et nouveau passant ----- */

el("commencer").addEventListener("click", nouveauPassant);

el("fermer").addEventListener("click", () => {
  session = null;
  dessinerToile(el("toile-fin"));
  afficherVue("fin");
});

el("nouveau").addEventListener("click", nouveauPassant);

el("reinitialiser").addEventListener("click", () => {
  try { localStorage.removeItem(CLE_STOCKAGE); } catch (err) { /* rien */ }
  etat = etatVide();
  semer(etat);
  sauver();
  session = null;
  fenetre = null;
  afficherVue("accueil");
  rafraichir();
});

// Si la largeur change (rotation du téléphone), l'aide peut changer
window.addEventListener("resize", rafraichir);

/* ========== 7. Démarrage ========== */

construirePalette();
dessinerQR();
rafraichir();
