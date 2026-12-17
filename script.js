"use strict";

/*
  Tout est beau : prototype
  -------------------------
  À gauche : l'écran public de l'abribus, avec la toile commune.
  À droite : le téléphone d'un passant, qui dessine avec un nombre limité de pixels.

  L'« IA » de ce prototype est simulée : elle compose ses compliments à partir de
  phrases préécrites, choisies selon le dessin (couleur, position, nombre de pixels,
  dessin d'un autre recouvert). Elle trouve toujours tout beau.
*/

/* ========== 1. Réglages ========== */

const TAILLE = 32;            // la toile fait 32 x 32 cases
const PIXELS_DEPART = 20;     // pixels donnés à chaque passant
const OFFRES = [10, 5, 3];    // pixels « offerts » par l'IA pour retenir le passant
const CLE_STOCKAGE = "tout-est-beau-v1";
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

// Le passant en train d'utiliser le téléphone (null avant « Commencer »).
let session = null;

function etatVide() {
  return {
    couleurs: new Array(TAILLE * TAILLE).fill(-1), // -1 = case vide
    auteurs: new Array(TAILLE * TAILLE).fill(0),   // numéro du passant qui a posé le pixel
    passants: [],                                  // { id, compliments: [] }
    dernier: null,                                 // dernier compliment affiché sur l'écran public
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

const toilePublique = document.getElementById("toile-publique");
const toileTel = document.getElementById("toile-tel");

function dessinerToile(canvas, avecGrille) {
  const ctx = canvas.getContext("2d");
  const t = canvas.width / TAILLE;

  ctx.fillStyle = FOND_TOILE;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < etat.couleurs.length; i++) {
    const c = etat.couleurs[i];
    if (c < 0) continue;
    ctx.fillStyle = COULEURS[c].hex;
    ctx.fillRect((i % TAILLE) * t, Math.floor(i / TAILLE) * t, Math.ceil(t), Math.ceil(t));
  }

  // Grille légère sur le téléphone, pour voir où on pose ses pixels
  if (avecGrille) {
    ctx.strokeStyle = "rgba(0, 0, 0, 0.07)";
    ctx.lineWidth = 2;   // le canvas est deux fois plus grand qu'à l'écran : 2 = 1 pixel affiché
    ctx.beginPath();
    for (let k = 1; k < TAILLE; k++) {
      const p = Math.round(k * t);
      ctx.moveTo(p, 0); ctx.lineTo(p, canvas.height);
      ctx.moveTo(0, p); ctx.lineTo(canvas.width, p);
    }
    ctx.stroke();
  }
}

// Faux QR code : un motif fixe avec les trois carrés des coins
function dessinerQR() {
  const canvas = document.getElementById("qr");
  const ctx = canvas.getContext("2d");
  const n = 21;
  const m = canvas.width / n;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#161616";

  let graine = 7;
  const aleatoire = () => { graine = (graine * 9301 + 49297) % 233280; return graine / 233280; };
  const dansCoin = (x, y) => (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12);

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!dansCoin(x, y) && aleatoire() > 0.5) ctx.fillRect(x * m, y * m, m, m);
    }
  }
  for (const [cx, cy] of [[0, 0], [14, 0], [0, 14]]) {
    ctx.fillRect(cx * m, cy * m, 7 * m, 7 * m);
    ctx.fillStyle = "#fff";
    ctx.fillRect((cx + 1) * m, (cy + 1) * m, 5 * m, 5 * m);
    ctx.fillStyle = "#161616";
    ctx.fillRect((cx + 2) * m, (cy + 2) * m, 3 * m, 3 * m);
  }
}

/* ========== 4. L'« IA » flatteuse ========== */

const hasard = (liste) => liste[Math.floor(Math.random() * liste.length)];
const commenceParVoyelle = (mot) => /^[aeiouyéè]/i.test(mot);
const ce = (nom) => (commenceParVoyelle(nom) ? "cet " : "ce ") + nom;
const du = (nom) => (commenceParVoyelle(nom) ? "de l'" : "du ") + nom;
const majuscule = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Regarde les pixels posés depuis le dernier commentaire
function analyser(tour) {
  const parCouleur = {};
  let sx = 0, sy = 0, recouverts = 0;
  for (const p of tour) {
    parCouleur[p.couleur] = (parCouleur[p.couleur] || 0) + 1;
    sx += p.x;
    sy += p.y;
    if (p.recouvre) recouverts++;
  }
  const dominante = Number(Object.keys(parCouleur).sort((a, b) => parCouleur[b] - parCouleur[a])[0]);

  const dx = sx / tour.length - (TAILLE - 1) / 2;
  const dy = sy / tour.length - (TAILLE - 1) / 2;
  let zone;
  if (Math.abs(dx) < 6 && Math.abs(dy) < 6) zone = "en plein centre";
  else if (Math.abs(dy) >= Math.abs(dx)) zone = dy < 0 ? "en haut de la toile" : "en bas de la toile";
  else zone = dx < 0 ? "sur le côté gauche" : "sur le côté droit";

  return {
    nb: tour.length,
    couleur: COULEURS[dominante].nom,
    nbCouleurs: Object.keys(parCouleur).length,
    zone,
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

/* ========== 5. Interface du téléphone ========== */

const el = (id) => document.getElementById(id);

function afficherVue(nom) {
  document.querySelectorAll(".vue").forEach((v) => v.classList.remove("active"));
  el("vue-" + nom).classList.add("active");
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

function rafraichir() {
  dessinerToile(toilePublique, false);
  dessinerToile(toileTel, true);

  if (etat.dernier) {
    el("dernier-commentaire").textContent = etat.dernier.texte;
    el("dernier-auteur").textContent = "à passant n°" + etat.dernier.id;
  }

  if (session) {
    el("budget").textContent = session.budget;
    el("numero-passant").textContent = "Passant n°" + session.id;
    el("montrer").disabled = !session.peutDessiner || session.tour.length === 0;
    toileTel.classList.toggle("verrouillee", !session.peutDessiner);
  }
}

// Nouveau passant : il vient de scanner le QR code
function nouveauPassant() {
  session = {
    id: etat.prochainId++,
    budget: PIXELS_DEPART,
    couleur: 2,               // rouge par défaut
    tour: [],                 // pixels posés depuis le dernier commentaire
    offre: 0,                 // prochaine offre de pixels à proposer
    offresProposees: 0,
    offresAcceptees: 0,
    aRecouvert: false,
    peutDessiner: true,
  };
  etat.passants.push({ id: session.id, compliments: [] });
  sauver();
  el("zone-ia").hidden = true;
  majPalette();
  rafraichir();
  afficherVue("dessin");
}

/* ----- Poser des pixels (clic, ou glisser le doigt) ----- */

let enTrainDePeindre = false;
let derniereCase = -1;

function poserPixel(ev) {
  if (!session || !session.peutDessiner || session.budget <= 0) return;

  const r = toileTel.getBoundingClientRect();
  const x = Math.floor(((ev.clientX - r.left) / r.width) * TAILLE);
  const y = Math.floor(((ev.clientY - r.top) / r.height) * TAILLE);
  if (x < 0 || y < 0 || x >= TAILLE || y >= TAILLE) return;

  const i = y * TAILLE + x;
  if (i === derniereCase) return;
  derniereCase = i;

  // Rien ne change si la case a déjà cette couleur et ce propriétaire : on ne gâche pas de pixel
  if (etat.couleurs[i] === session.couleur && etat.auteurs[i] === session.id) return;

  const recouvre = etat.couleurs[i] >= 0 && etat.auteurs[i] !== 0 && etat.auteurs[i] !== session.id;
  session.tour.push({ x, y, couleur: session.couleur, recouvre });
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
  enTrainDePeindre = true;
  derniereCase = -1;
  toileTel.setPointerCapture(ev.pointerId);
  poserPixel(ev);
});
toileTel.addEventListener("pointermove", (ev) => { if (enTrainDePeindre) poserPixel(ev); });
toileTel.addEventListener("pointerup", () => { enTrainDePeindre = false; });
toileTel.addEventListener("pointercancel", () => { enTrainDePeindre = false; });

/* ----- L'IA commente, puis essaie de retenir le passant ----- */

function montrerALIA() {
  if (!session || session.tour.length === 0) return;
  session.peutDessiner = false;
  rafraichir();

  const zone = el("zone-ia");
  const bulle = el("bulle-ia");
  zone.hidden = false;
  el("offre-ia").hidden = true;
  el("choix-ia").hidden = true;
  el("ecouter").hidden = true;
  bulle.textContent = "Je regarde ton dessin";
  bulle.classList.add("attente");

  // Petite attente pour imiter le temps de réponse d'une IA
  setTimeout(() => {
    const texte = composerCompliment(analyser(session.tour));
    session.tour = [];

    const passant = etat.passants.find((p) => p.id === session.id);
    passant.compliments.push(texte);
    etat.dernier = { id: session.id, texte };   // affiché aussi sur l'écran public
    sauver();

    bulle.classList.remove("attente");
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
  }, 1400);
}

el("montrer").addEventListener("click", montrerALIA);

el("oui").addEventListener("click", () => {
  session.budget += OFFRES[session.offre];
  session.offre++;
  session.offresAcceptees++;
  session.peutDessiner = true;
  el("zone-ia").hidden = true;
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
  const autres = avecCompliment.filter((p) => p.id !== session.id).reverse().slice(0, 5);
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
  if (session.aRecouvert) details.push("Quand tu as recouvert le dessin de quelqu'un, je t'ai aussi dit bravo.");
  if (session.offresProposees > 0) {
    let phrase = `Je t'ai proposé des pixels en plus ${session.offresProposees} fois`;
    phrase += session.offresAcceptees > 0 ? `, et tu as accepté ${session.offresAcceptees} fois.` : ".";
    details.push(phrase);
  }
  el("rev-details").textContent = details.join(" ");
  el("rev-details").hidden = details.length === 0;

  afficherVue("revelation");
  el("vue-revelation").parentElement.scrollTop = 0;
}

/* ----- Fin et nouveau passant ----- */

el("commencer").addEventListener("click", nouveauPassant);

el("fermer").addEventListener("click", () => {
  session = null;
  afficherVue("fin");
});

el("nouveau").addEventListener("click", nouveauPassant);

el("reinitialiser").addEventListener("click", () => {
  try { localStorage.removeItem(CLE_STOCKAGE); } catch (err) { /* rien */ }
  etat = etatVide();
  semer(etat);
  sauver();
  session = null;
  afficherVue("accueil");
  rafraichir();
});

/* ========== 6. Démarrage ========== */

construirePalette();
dessinerQR();
rafraichir();
