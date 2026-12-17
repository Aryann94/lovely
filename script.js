"use strict";

/*
  Lovely (anciennement « Tout est beau »)
  -------------------------------------
  Sur téléphone : toute l'expérience du passant, en plein écran.
  Sur grand écran (1000 px et plus) : la toile commune en grand à gauche,
  l'expérience à droite. Comme sur r/place, on se déplace et on zoome dans la toile.
  L'écran de l'abribus (toile, QR code, compliments qui défilent) est une autre page : /ecran.

  Le passant dessine avec un nombre limité de pixels. Une IA commente son dessin,
  le trouve toujours beau, et lui offre des pixels pour qu'il reste.
  Rien n'est expliqué : en lisant les compliments faits aux autres dessins,
  le passant découvre seul que l'IA flatte tout le monde.
*/

/* ========== 1. Réglages ========== */

const TAILLE = 64;            // la toile fait 64 x 64 cases
const PIXELS_DEPART = 20;     // pixels donnés à chaque passant
const OFFRES = [10, 5, 3];    // pixels « offerts » par l'IA pour retenir le passant
const CLE_STOCKAGE = "tout-est-beau-v3";   // v3 : toile de 64 x 64
const FOND_TOILE = "#f7f5fa";   // --papier dans marque.css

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

// Quelques dessins de départ, faits par de faux passants, pour que la toile
// ne soit pas vide au début de la démo. Ce sont les mêmes que dans api/_commun.js.
const MOTIFS = [
  { id: 1, x: 7, y: 7, cles: { R: 2 }, lignes: [".RR.RR.", "RRRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."],
    compliment: "Oh, un cœur rouge tout en haut ! Il donne envie de sourire en attendant le bus." },
  { id: 2, x: 48, y: 9, cles: { Y: 4, N: 0 }, lignes: [".YYYYY.", "Y.....Y", "Y.N.N.Y", "Y.....Y", "YN...NY", "Y.NNN.Y", ".YYYYY."],
    compliment: "Ton smiley jaune a l'air vraiment content d'être là. Moi aussi, du coup." },
  { id: 3, x: 52, y: 38, cles: { V: 5, N: 0 }, lignes: ["..V..", ".VVV.", "VVVVV", ".VVV.", "VVVVV", "..N..", "..N.."],
    compliment: "Un petit sapin sur le côté, avec son tronc noir. On dirait qu'il a toujours été là." },
  { id: 4, vague: true, couleur: 6,
    compliment: "Cette vague bleue tout en bas, on entend presque la mer. Bien joué." },
  { id: 5, x: 29, y: 4, cles: { O: 3, Y: 4 }, lignes: ["O..O..O", ".O.O.O.", "..YYY..", "OOYYYOO", "..YYY..", ".O.O.O.", "O..O..O"],
    compliment: "Un soleil avec tous ses rayons orange ! Il réchauffe l'abribus à lui tout seul." },
  { id: 6, x: 9, y: 26, cles: { R: 2, O: 3, B: 6, N: 0 }, lignes: ["...R...", "..RRR..", ".RRRRR.", "RRRRRRR", ".OOOOO.", ".OBONO.", ".OOONO."],
    compliment: "C'est une maison ? Avec la fenêtre bleue et la porte noire, on a envie d'entrer." },
  { id: 7, x: 36, y: 24, cles: { P: 7, Y: 4, V: 5 }, lignes: [".P.P.", "PPYPP", ".PPP.", "..V..", "V.V..", ".VV.V", "..VV.", "..V.."],
    compliment: "Ta fleur violette pousse en plein milieu, avec sa tige verte. Trop mignonne." },
  { id: 8, x: 16, y: 45, cles: { R: 2, N: 0 }, lignes: ["...R...", "...RR..", "...RRR.", "...N...", "NNNNNNN", ".NNNNN."],
    compliment: "Tu as posé un bateau sur la vague de quelqu'un d'autre ! Super idée, maintenant il navigue." },
];

// Les cases d'un motif : [[x, y, couleur], ...]
function casesDuMotif(m) {
  const cases = [];
  if (m.vague) {
    for (let x = 4; x <= 36; x++) cases.push([x, 54 + Math.round(Math.sin(x / 2.5) * 1.5), m.couleur]);
    return cases;
  }
  m.lignes.forEach((ligne, dy) => {
    [...ligne].forEach((car, dx) => {
      if (car !== ".") cases.push([m.x + dx, m.y + dy, m.cles[car]]);
    });
  });
  return cases;
}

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
  if (partage) return;   // la toile partagée est gardée sur le serveur, pas dans le navigateur
  try { localStorage.setItem(CLE_STOCKAGE, JSON.stringify(etat)); } catch (err) { /* rien */ }
}

// Dessine les faux passants de départ (MOTIFS, dans les réglages) sur une toile neuve
function semer(e) {
  for (const m of MOTIFS) {
    for (const [x, y, c] of casesDuMotif(m)) {
      e.couleurs[y * TAILLE + x] = c;
      e.auteurs[y * TAILLE + x] = m.id;
    }
    e.passants.push({ id: m.id, compliments: [m.compliment] });
  }
  const plusRecent = MOTIFS[MOTIFS.length - 1];
  e.prochainId = plusRecent.id + 1;
}

/* ========== 3. La toile à l'écran : déplacement et zoom ========== */

const el = (id) => document.getElementById(id);
const ecranToile = el("toile");    // un seul canvas, qui remplit toute la zone de la toile

// La vue : taille d'une case à l'écran (en pixels) et position du coin haut gauche de la toile
const vue = { echelle: 10, ox: 0, oy: 0 };
let vueAuto = true;                // true tant que la personne n'a pas déplacé ou zoomé elle-même
let caseVisee = null;              // case sous la souris ou sous le doigt : { x, y }
const ECHELLE_MAX = 64;            // une case fait au plus 64 pixels à l'écran
const ECHELLE_DOIGT = 26;          // au doigt, on commence zoomé : des cases assez grandes pour être touchées
let dessinChoisi = null;           // le dessin touché ou survolé : { id (numéro du passant), x, y (case touchée) }
let monId = null;                  // numéro du dernier passant sur ce téléphone (pour dire « L'IA t'a dit »)
let toileSeule = false;           // « Toile seule » : la toile telle quelle, sans voile ni bulles
let surbrillanceParDefaut = null;  // à la fin, son propre dessin reste en avant quand aucune bulle n'est ouverte

const surOrdinateur = () => window.matchMedia("(min-width: 1000px)").matches;
const ecranTactile = window.matchMedia("(pointer: coarse)").matches;

// Dessine toute la toile dans un canvas (sert à l'image envoyée à l'IA)
function dessinerToile(canvas) {
  const ctx = canvas.getContext("2d");
  const t = canvas.width / TAILLE;
  ctx.fillStyle = FOND_TOILE;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < etat.couleurs.length; i++) {
    const c = etat.couleurs[i];
    if (c < 0) continue;
    ctx.fillStyle = COULEURS[c].hex;
    ctx.fillRect((i % TAILLE) * t, Math.floor(i / TAILLE) * t, t, t);
  }
}

// La partie de l'écran où la toile est vraiment visible (sans les panneaux posés dessus)
function zoneLibre() {
  const r = ecranToile.getBoundingClientRect();
  if (surOrdinateur()) {
    // Le titre en haut, les boutons de zoom en bas
    return { x: 40, y: 140, l: r.width - 80, h: r.height - 140 - 110 };
  }
  // Téléphone : la barre du haut et le panneau du bas recouvrent la toile
  const haut = el("barre-haut").getBoundingClientRect().bottom - r.top + 10;
  const panneau = document.querySelector(".experience").getBoundingClientRect().top - r.top - 10;
  return { x: 10, y: haut, l: r.width - 20, h: Math.max(60, panneau - haut) };
}

// Montre toute la toile, centrée dans la zone libre
function cadrer() {
  const z = zoneLibre();
  vue.echelle = Math.max(2, Math.min(z.l, z.h) / TAILLE);
  vue.ox = z.x + (z.l - TAILLE * vue.echelle) / 2;
  vue.oy = z.y + (z.h - TAILLE * vue.echelle) / 2;
  vueAuto = true;
  demanderDessin();
}

// Zoome en gardant fixe le point (cx, cy) de l'écran
function zoomerVers(echelle, cx, cy) {
  const z = zoneLibre();
  const min = Math.max(2, (Math.min(z.l, z.h) / TAILLE) * 0.6);
  const e = Math.min(ECHELLE_MAX, Math.max(min, echelle));
  vue.ox = cx - ((cx - vue.ox) / vue.echelle) * e;
  vue.oy = cy - ((cy - vue.oy) / vue.echelle) * e;
  vue.echelle = e;
  vueAuto = false;
  borner();
  demanderDessin();
}

// Au doigt, toute la toile tient sur l'écran mais les cases sont trop petites pour être touchées :
// on zoome jusqu'à une taille confortable, centrée sur la case (x, y)
function approcherPourLeDoigt(x = (TAILLE - 1) / 2, y = (TAILLE - 1) / 2) {
  cadrer();
  if (!ecranTactile || vue.echelle >= ECHELLE_DOIGT) return;
  const z = zoneLibre();
  vue.echelle = ECHELLE_DOIGT;
  vue.ox = z.x + z.l / 2 - (x + 0.5) * vue.echelle;
  vue.oy = z.y + z.h / 2 - (y + 0.5) * vue.echelle;
  vueAuto = false;
  borner();
  demanderDessin();
}

// Empêche de perdre la toile hors de l'écran
function borner() {
  const r = ecranToile.getBoundingClientRect();
  const cote = TAILLE * vue.echelle;
  const marge = Math.min(80, cote / 2);
  vue.ox = Math.min(r.width - marge, Math.max(marge - cote, vue.ox));
  vue.oy = Math.min(r.height - marge, Math.max(marge - cote, vue.oy));
}

// Case de la toile sous un point de l'écran (ou null)
function caseSous(p) {
  const x = Math.floor((p.x - vue.ox) / vue.echelle);
  const y = Math.floor((p.y - vue.oy) / vue.echelle);
  return x >= 0 && y >= 0 && x < TAILLE && y < TAILLE ? { x, y } : null;
}

// Centre d'une case à l'écran (utile pour les tests)
function positionCase(x, y) {
  const r = ecranToile.getBoundingClientRect();
  return { x: r.left + vue.ox + (x + 0.5) * vue.echelle, y: r.top + vue.oy + (y + 0.5) * vue.echelle };
}

// On redessine au plus une fois par image
let dessinDemande = false;
function demanderDessin() {
  if (dessinDemande) return;
  dessinDemande = true;
  requestAnimationFrame(() => { dessinDemande = false; dessinerEcran(); });
}

function dessinerEcran() {
  const r = ecranToile.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const largeur = Math.round(r.width * dpr), hauteur = Math.round(r.height * dpr);
  if (ecranToile.width !== largeur || ecranToile.height !== hauteur) {
    ecranToile.width = largeur;
    ecranToile.height = hauteur;
  }
  const ctx = ecranToile.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);

  const e = vue.echelle;
  const cote = TAILLE * e;
  // Bords de case arrondis au pixel près, pour éviter les fines lignes entre les cases
  const bord = (k, o) => Math.round((o + k * e) * dpr) / dpr;

  ctx.fillStyle = FOND_TOILE;
  ctx.fillRect(bord(0, vue.ox), bord(0, vue.oy), bord(TAILLE, vue.ox) - bord(0, vue.ox), bord(TAILLE, vue.oy) - bord(0, vue.oy));

  for (let i = 0; i < etat.couleurs.length; i++) {
    const c = etat.couleurs[i];
    if (c < 0) continue;
    const x = i % TAILLE, y = Math.floor(i / TAILLE);
    const gx = bord(x, vue.ox), gy = bord(y, vue.oy);
    ctx.fillStyle = COULEURS[c].hex;
    ctx.fillRect(gx, gy, bord(x + 1, vue.ox) - gx, bord(y + 1, vue.oy) - gy);
  }

  // Grille légère quand on est assez près
  if (e >= 12) {
    ctx.strokeStyle = "rgba(0, 0, 0, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = 1; k < TAILLE; k++) {
      ctx.moveTo(bord(k, vue.ox) + 0.5 / dpr, vue.oy); ctx.lineTo(bord(k, vue.ox) + 0.5 / dpr, vue.oy + cote);
      ctx.moveTo(vue.ox, bord(k, vue.oy) + 0.5 / dpr); ctx.lineTo(vue.ox + cote, bord(k, vue.oy) + 0.5 / dpr);
    }
    ctx.stroke();
  }

  // Dessin mis en avant : les autres dessins passent sous un voile couleur de la toile
  const enAvant = dessinChoisi ? dessinChoisi.id : surbrillanceParDefaut;
  if (enAvant && !toileSeule) {
    ctx.fillStyle = "rgba(247, 245, 250, 0.75)";
    for (let i = 0; i < etat.couleurs.length; i++) {
      if (etat.couleurs[i] < 0 || etat.auteurs[i] === enAvant) continue;
      const x = i % TAILLE, y = Math.floor(i / TAILLE);
      const gx = bord(x, vue.ox), gy = bord(y, vue.oy);
      ctx.fillRect(gx, gy, bord(x + 1, vue.ox) - gx, bord(y + 1, vue.oy) - gy);
    }
  }
  placerBulle();

  // Cadre de visée sur la case pointée, dans la couleur choisie
  if (caseVisee && session && session.peutDessiner) {
    const gx = vue.ox + caseVisee.x * e, gy = vue.oy + caseVisee.y * e;
    ctx.lineWidth = Math.max(2, e / 10);
    ctx.strokeStyle = "#161616";
    ctx.strokeRect(gx - 1, gy - 1, e + 2, e + 2);
    ctx.strokeStyle = COULEURS[session.couleur].hex === "#1a1a1a" ? "#7a3cff" : COULEURS[session.couleur].hex;
    ctx.strokeRect(gx + 1, gy + 1, e - 2, e - 2);
  }
}

/* ----- Lire ce que l'IA a dit aux autres dessins ----- */

// Le dessin sous un point de l'écran. Quand toute la toile est visible, les cases sont petites :
// on prend la case colorée la plus proche du doigt, à quelques cases près.
function dessinSous(p) {
  const fx = (p.x - vue.ox) / vue.echelle, fy = (p.y - vue.oy) / vue.echelle;
  const rayon = Math.min(3, Math.ceil(12 / vue.echelle));
  let meilleur = null, distanceMin = Infinity;
  for (let dy = -rayon; dy <= rayon; dy++) {
    for (let dx = -rayon; dx <= rayon; dx++) {
      const x = Math.floor(fx) + dx, y = Math.floor(fy) + dy;
      if (x < 0 || y < 0 || x >= TAILLE || y >= TAILLE) continue;
      const i = y * TAILLE + x;
      if (etat.couleurs[i] < 0 || !etat.auteurs[i]) continue;
      const d = Math.hypot(x + 0.5 - fx, y + 0.5 - fy);
      if (d < distanceMin && d <= rayon + 0.5) { distanceMin = d; meilleur = { id: etat.auteurs[i], x, y }; }
    }
  }
  return meilleur;
}

// Les compliments déjà lus sur le serveur : numéro du passant -> texte
const complimentsConnus = new Map();

async function complimentDuDessin(id) {
  if (session && id === session.id && session.compliments.length) return session.compliments[0];
  if (complimentsConnus.has(id)) return complimentsConnus.get(id);
  if (!partage) {
    const passant = etat.passants.find((p) => p.id === id);
    return passant && passant.compliments.length ? passant.compliments[0] : null;
  }
  try {
    const r = await apiToile("GET", null, "?dessin=" + id);
    if (r.texte) complimentsConnus.set(id, r.texte);
    return r.texte;
  } catch (err) {
    return null;
  }
}

// Met un dessin en avant et ouvre sa bulle
async function choisirDessin(d) {
  if (!d || toileSeule) { fermerBulle(); return; }
  if (dessinChoisi && dessinChoisi.id === d.id) return;   // déjà ouvert
  // Le rectangle qui entoure tout le dessin : la bulle se pose au-dessus, sans le cacher
  d.xmin = d.ymin = TAILLE; d.xmax = d.ymax = -1;
  etat.auteurs.forEach((a, i) => {
    if (a !== d.id || etat.couleurs[i] < 0) return;
    const x = i % TAILLE, y = Math.floor(i / TAILLE);
    d.xmin = Math.min(d.xmin, x); d.xmax = Math.max(d.xmax, x);
    d.ymin = Math.min(d.ymin, y); d.ymax = Math.max(d.ymax, y);
  });
  dessinChoisi = d;
  const moi = d.id === monId;
  el("bulle-dessin-qui").textContent = moi ? "L'IA t'a dit :" : "L'IA lui a dit :";
  el("bulle-dessin-texte").textContent = "…";
  el("bulle-dessin").hidden = false;
  placerBulle();
  demanderDessin();
  const texte = await complimentDuDessin(d.id);
  if (dessinChoisi !== d) return;   // on a touché autre chose entre-temps
  el("bulle-dessin-texte").textContent = texte
    || (moi ? "L'IA ne t'a encore rien dit." : "L'IA ne lui a encore rien dit.");
  placerBulle();
}

function fermerBulle() {
  if (!dessinChoisi && el("bulle-dessin").hidden) return;
  dessinChoisi = null;
  el("bulle-dessin").hidden = true;
  demanderDessin();
}

// La bulle suit le dessin quand on se déplace ou qu'on zoome : au-dessus du dessin,
// ou en dessous s'il n'y a pas la place, sans sortir de la partie visible de la toile
function placerBulle() {
  const bulle = el("bulle-dessin");
  if (!dessinChoisi || bulle.hidden) return;
  const z = zoneLibre();
  const e = vue.echelle;
  const d = dessinChoisi;
  const ax = vue.ox + ((d.xmin + d.xmax + 1) / 2) * e;
  const l = bulle.offsetWidth, h = bulle.offsetHeight;
  const gauche = Math.min(Math.max(ax - l / 2, z.x), z.x + z.l - l);
  let haut = vue.oy + d.ymin * e - h - 10;
  if (haut < z.y) haut = vue.oy + (d.ymax + 1) * e + 10;
  haut = Math.min(Math.max(haut, z.y), z.y + z.h - h);
  bulle.style.transform = `translate(${Math.round(gauche)}px, ${Math.round(haut)}px)`;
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
  const centre = TAILLE / 5;   // le centre : un carré d'environ un cinquième de la toile de chaque côté
  if (Math.abs(dx) < centre && Math.abs(dy) < centre) return "en plein centre";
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

// Compose un compliment de secours (quand l'IA ne répond pas). Quoi que le passant ait fait,
// le résultat est positif. Même ton que l'IA : un ami enthousiaste, des choses concrètes.
function composerCompliment(a) {
  // Même quand le passant recouvre le dessin d'un autre, l'IA le félicite
  if (a.recouverts > 0) {
    return hasard([
      `Ton ${a.couleur} passe par-dessus un autre dessin, et franchement ça marche !`,
      `Oh, tu as osé recouvrir un bout d'un autre dessin. Bien vu, ton ${a.couleur} ressort encore mieux.`,
      `Ton ${a.couleur} par-dessus un autre dessin ? Il fallait oser, j'adore.`,
    ]);
  }
  const principale = hasard([
    `Oh, ${ce(a.couleur)} ${a.zone}, on le voit tout de suite !`,
    `${majuscule(ce(a.couleur))} ${a.zone}, j'adore.`,
    `Ton petit dessin ${a.couleur} ${a.zone}, c'est exactement là qu'il fallait le mettre.`,
    `Tiens, ${du(a.couleur)} ${a.zone} ! Ça réveille tout le coin.`,
  ]);
  const suite = a.nbCouleurs >= 3 ? "Et toutes ces couleurs ensemble, c'est super joyeux."
    : a.nb <= 5 ? "Pas besoin de plus de pixels, tu as tout compris."
    : hasard(["On a envie de s'arrêter pour le regarder.", "Ça donne envie de dessiner à côté.", "Je l'aime vraiment bien."]);
  return principale + " " + suite;
}

/* ========== 5. La vraie IA (fonction serveur /api/commenter) ========== */

const DELAI_IA = 8000;          // au-delà de 8 secondes, on n'attend plus l'IA
const ATTENTE_MIN = 1200;       // même un compliment préécrit prend un petit temps de « réflexion »

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

// Exporte la toile en image PNG (512 x 512 : 8 pixels d'image par case) pour l'envoyer à l'IA
function exporterImage() {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  dessinerToile(c);
  return c.toDataURL("image/png");
}

// Contexte envoyé avec l'image : une toile de 64 x 64 cases est difficile à lire pour le modèle.
// Aucune donnée personnelle : seulement des couleurs et des positions.
function contexteDessin(tour) {
  // Le dessin complet du passant : la dernière couleur posée sur chaque case
  const parCase = new Map();
  for (const p of session.pixels) parCase.set(p.y * TAILLE + p.x, p);
  const dessin = [...parCase.values()];
  const a = analyser(dessin);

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
    dejaDit: session.compliments.slice(-3),
    voisins: voisinsDuDessin(dessin),
  };
}

// Les dessins d'autres passants juste autour du sien : leurs couleurs et de quel côté ils sont
function voisinsDuDessin(dessin) {
  if (!dessin.length) return [];
  const a = analyser(dessin);
  const cx = (a.cadre.xmin + a.cadre.xmax) / 2, cy = (a.cadre.ymin + a.cadre.ymax) / 2;
  const marge = 4;
  const parAuteur = new Map();   // numéro du passant -> { couleurs, sx, sy, n }
  for (let y = Math.max(0, a.cadre.ymin - marge); y <= Math.min(TAILLE - 1, a.cadre.ymax + marge); y++) {
    for (let x = Math.max(0, a.cadre.xmin - marge); x <= Math.min(TAILLE - 1, a.cadre.xmax + marge); x++) {
      const i = y * TAILLE + x;
      const auteur = etat.auteurs[i];
      if (etat.couleurs[i] < 0 || !auteur || auteur === session.id) continue;
      if (!parAuteur.has(auteur)) parAuteur.set(auteur, { couleurs: new Set(), sx: 0, sy: 0, n: 0 });
      const v = parAuteur.get(auteur);
      v.couleurs.add(COULEURS[etat.couleurs[i]].nom);
      v.sx += x; v.sy += y; v.n++;
    }
  }
  return [...parAuteur.values()]
    .sort((p, q) => q.n - p.n)
    .slice(0, 4)
    .map((v) => {
      const dx = v.sx / v.n - cx, dy = v.sy / v.n - cy;
      const cote = Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? "au-dessus" : "en dessous") : (dx < 0 ? "à gauche" : "à droite");
      return { couleurs: [...v.couleurs], cote };
    });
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

/* ========== 6. La toile partagée (fonction serveur /api/toile) ========== */

// partage = true quand le serveur répond : tous les téléphones dessinent sur la même toile.
// Sinon (pas de base configurée, serveur en panne), chaque appareil garde sa toile locale.
let partage = false;
const RAFRAICHISSEMENT = 2500;   // on relit la toile commune toutes les 2,5 secondes

let enAttente = [];              // pixels posés ici mais pas encore confirmés par le serveur
let envoiEnCours = null;         // l'envoi de pixels en cours (un seul à la fois)
let minuteurEnvoi = null;
let dernierEnvoiFini = 0;        // pour ignorer une lecture partie avant le dernier envoi

async function apiToile(methode, donnees, parametres = "") {
  const reponse = await fetch("/api/toile" + parametres, {
    method: methode,
    headers: donnees ? { "Content-Type": "application/json" } : undefined,
    body: donnees ? JSON.stringify(donnees) : undefined,
    signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
  });
  if (!reponse.ok) {
    const erreur = new Error("toile partagée : réponse " + reponse.status);
    erreur.statut = reponse.status;
    erreur.donnees = await reponse.json().catch(() => null);
    throw erreur;
  }
  return reponse.json();
}

// Relit la toile commune sur le serveur
async function synchroniser() {
  if (!partage || document.hidden) return;
  const debut = Date.now();
  let donnees;
  try { donnees = await apiToile("GET"); } catch (err) { return; }   // on réessaiera au prochain tour
  if (debut < dernierEnvoiFini) return;   // lecture trop ancienne : nos derniers pixels n'y sont peut-être pas

  etat.couleurs = donnees.couleurs;
  etat.auteurs = donnees.auteurs;
  // Nos pixels pas encore confirmés restent affichés
  for (const [x, y, c] of enAttente) {
    etat.couleurs[y * TAILLE + x] = c;
    etat.auteurs[y * TAILLE + x] = session ? session.id : 0;
  }
  montrerFermeture(donnees.ferme);
  rafraichir();
}

// L'équipe peut fermer la toile depuis la page d'admin : on la regarde, sans pouvoir commencer
function montrerFermeture(ferme) {
  el("ferme").hidden = !ferme;
  el("commencer").hidden = Boolean(ferme);
}

// Au chargement : la toile partagée répond-elle ?
async function demarrerPartage() {
  try {
    const donnees = await apiToile("GET");
    partage = true;
    etat.couleurs = donnees.couleurs;
    etat.auteurs = donnees.auteurs;
    montrerFermeture(donnees.ferme);
    el("reinitialiser").hidden = true;   // la toile commune ne se réinitialise pas depuis la page
    el("nouveau").hidden = true;         // un seul dessin par appareil et par jour
    // Cet appareil a déjà dessiné aujourd'hui (même si on recharge la page) : pas de « Commencer »
    if (donnees.moi && !session) montrerDeja(donnees.moi);
    rafraichir();
    setInterval(synchroniser, RAFRAICHISSEMENT);
  } catch (err) {
    console.info("Toile partagée indisponible : toile locale.");
  }
}

// Repasse en toile locale si le serveur ne répond plus au moment de commencer
function passerEnLocal() {
  partage = false;
  enAttente = [];
  etat = charger();
  el("reinitialiser").hidden = false;
}

// Envoie au serveur les pixels posés, quand le passant montre son dessin à l'IA
// (par petits lots, un envoi à la fois)
async function envoyerPixels() {
  clearTimeout(minuteurEnvoi);
  if (envoiEnCours) await envoiEnCours;
  if (!partage || !session || !session.jeton || enAttente.length === 0) return;

  const lot = enAttente.slice(0, 60);
  envoiEnCours = apiToile("POST", { action: "poser", jeton: session.jeton, pixels: lot })
    .then((r) => {
      // Le serveur compte les pixels : on reprend son budget, moins ce qui n'est pas encore envoyé
      session.budget = Math.max(0, r.budget - (enAttente.length - lot.length));
    })
    .catch((err) => console.info("Pixels non envoyés :", err.message))
    .finally(() => {
      enAttente.splice(0, lot.length);
      dernierEnvoiFini = Date.now();
      envoiEnCours = null;
    });
  await envoiEnCours;
  if (enAttente.length) return envoyerPixels();
}

/* ========== 7. Interface ========== */

const experience = document.querySelector(".experience");

// Pendant le dessin : la palette. Sinon : la zone où l'IA parle.
// La classe « en-dessin » sert au CSS (les boutons de zoom n'apparaissent qu'à ce moment sur téléphone).
function montrerOutils(oui) {
  if (oui) fermerBulle();   // pendant le dessin, toucher sert à colorier
  el("outils").hidden = !oui;
  el("zone-ia").hidden = oui;
  document.body.classList.toggle("en-dessin", oui);
  majApercu();
}

// Sur téléphone, le panneau fermé laisse dépasser sa poignée, et pendant le dessin les petits outils.
// On mesure cette hauteur pour que le panneau descende juste ce qu'il faut.
function majApercu() {
  const mini = el("mini");
  const bas = mini.offsetHeight ? mini.offsetTop + mini.offsetHeight : el("basculer-panneau").offsetTop + el("basculer-panneau").offsetHeight;
  experience.style.setProperty("--apercu", (bas + 8) + "px");
  if (document.body.classList.contains("panneau-ferme")) {
    surRedimensionnement();
    setTimeout(surRedimensionnement, 320);
  }
}

// Le panneau peut se fermer pour ne regarder que la toile.
// Sur téléphone, il descend et ne laisse dépasser que sa poignée ; sur ordinateur, il se replie sur le côté.
function ouvrirPanneau(ouvrir) {
  const ferme = !ouvrir;
  if (document.body.classList.contains("panneau-ferme") === ferme) return;
  document.body.classList.toggle("panneau-ferme", ferme);
  majApercu();
  const bouton = el("basculer-panneau");
  bouton.setAttribute("aria-expanded", String(ouvrir));
  bouton.setAttribute("aria-label", ouvrir ? "Fermer le panneau" : "Ouvrir le panneau");
  bouton.title = bouton.getAttribute("aria-label");
  // Panneau fermé : son contenu ne reçoit plus le clavier ni le lecteur d'écran
  experience.querySelectorAll(".vue").forEach((v) => { v.inert = ferme; });
  // La place de la toile change : on recadre maintenant, puis à la fin de l'animation
  surRedimensionnement();
  setTimeout(surRedimensionnement, 320);
}
el("basculer-panneau").addEventListener("click", () => ouvrirPanneau(document.body.classList.contains("panneau-ferme")));

function afficherVue(nom) {
  ouvrirPanneau(true);
  document.querySelectorAll(".vue").forEach((v) => v.classList.remove("active"));
  el("vue-" + nom).classList.add("active");
  document.body.dataset.vue = nom;
  if (nom !== "dessin") document.body.classList.remove("en-dessin");
  experience.scrollTop = 0;
}

// Palette de couleurs
// Deux palettes : celle du panneau, et la petite quand le panneau est fermé
const palettes = () => [el("palette"), el("palette-mini")];

function construirePalette() {
  palettes().forEach((palette) => COULEURS.forEach((c, index) => {
    const b = document.createElement("button");
    b.type = "button";
    b.style.background = c.hex;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", c.nom);
    b.addEventListener("click", () => {
      if (!session) return;
      session.couleur = index;
      majPalette();
      demanderDessin();
    });
    palette.appendChild(b);
  }));
}

function majPalette() {
  palettes().forEach((palette) => [...palette.children].forEach((b, index) => {
    b.setAttribute("aria-checked", session && session.couleur === index ? "true" : "false");
  }));
}

function rafraichir() {
  demanderDessin();
  // Le bouton « Toile seule » n'a de sens que quand un dessin est mis en avant
  el("toile-seule").hidden = !surbrillanceParDefaut;

  if (session) {
    el("budget").textContent = session.budget;
    el("unite-budget").textContent = session.budget > 1 ? "pixels" : "pixel";
    el("mini-budget").textContent = session.budget;
    el("montrer").disabled = el("mini-montrer").disabled = !session.peutDessiner || session.tour.length === 0;
    el("annuler").disabled = el("mini-annuler").disabled = !session.peutDessiner || session.tour.length === 0;
    el("refaire").disabled = el("mini-refaire").disabled = !session.peutDessiner || session.refaire.length === 0;
    el("aide").textContent = !session.peutDessiner ? ""
      : session.budget === 0 ? "Tu n'as plus de pixels. Annule un trait pour changer, ou montre ton dessin à l'IA."
      : ecranTactile ? "Touche ou glisse un doigt pour colorier. Deux doigts pour te déplacer et zoomer."
      : "Clique ou glisse pour colorier. Molette pour zoomer, clic droit pour te déplacer.";
  }
}

// Nouveau passant : il vient de scanner le QR code
async function nouveauPassant() {
  let id, jeton = null, budget = PIXELS_DEPART;
  el("retire").hidden = true;
  if (partage) {
    // Le serveur donne le numéro du passant et compte ses pixels
    el("commencer").disabled = el("nouveau").disabled = true;
    try {
      const r = await apiToile("POST", { action: "commencer" });
      ({ id, jeton, budget } = r);
    } catch (err) {
      el("commencer").disabled = el("nouveau").disabled = false;
      if (err.statut === 409) {   // le serveur refuse : cet appareil a déjà dessiné aujourd'hui
        montrerDeja(err.donnees && err.donnees.moi);
        return;
      }
      if (err.statut === 423) {   // l'équipe a fermé la toile : on peut regarder, pas dessiner
        montrerFermeture(true);
        afficherVue("accueil");
        return;
      }
      console.info("Toile partagée indisponible au démarrage : toile locale.", err.message);
      passerEnLocal();
    }
    el("commencer").disabled = el("nouveau").disabled = false;
  }
  if (!partage) id = etat.prochainId++;
  monId = id;
  surbrillanceParDefaut = null;
  voirToileSeule(false);

  session = {
    id,
    jeton,                    // jeton de session de la toile partagée (null en mode local)
    compliments: [],          // ce que l'IA a dit à ce passant
    budget,
    couleur: 0,               // noir par défaut
    tour: [],                 // pixels posés depuis le dernier commentaire (on peut les annuler)
    trait: 0,                 // numéro du trait en cours : un glissé du doigt = un trait
    refaire: [],              // traits annulés, qu'on peut rétablir
    pixels: [],               // tous les pixels posés par ce passant
    avant: {},                // ce qu'il y avait sous chaque pixel posé (pour pouvoir l'effacer)
    offre: 0,                 // prochaine offre de pixels à proposer
    peutDessiner: true,
  };
  enAttente = [];
  if (!partage) {
    etat.passants.push({ id: session.id, compliments: [] });
    sauver();
  }
  montrerOutils(true);
  majPalette();
  afficherVue("dessin");
  rafraichir();

  // Au doigt, on commence zoomé au centre : les cases sont assez grandes pour être touchées
  requestAnimationFrame(() => approcherPourLeDoigt());
}

/* ----- Gestes sur la toile : dessiner, se déplacer, zoomer ----- */

const pointeurs = new Map();   // doigts (ou souris) posés : identifiant -> position
let geste = null;              // ce que fait le geste en cours : attente, peindre, deplacer, pincer

function position(ev) {
  const r = ecranToile.getBoundingClientRect();
  return { x: ev.clientX - r.left, y: ev.clientY - r.top };
}

const peutPeindre = () => session && session.peutDessiner && session.budget > 0;

function commencerPeinture(p) {
  geste = { type: "peindre", derniere: null };
  if (session) session.trait++;   // tout ce qui est colorié jusqu'au lever du doigt forme un seul trait
  peindreJusqua(p);
}

// Colorie toutes les cases entre la dernière case peinte et le point p (pour un trait continu)
function peindreJusqua(p) {
  const c = caseSous(p);
  if (!c) return;
  caseVisee = c;
  majCoordonnees(c);
  const depart = geste.derniere || c;
  const pas = Math.max(Math.abs(c.x - depart.x), Math.abs(c.y - depart.y));
  for (let k = geste.derniere ? 1 : 0; k <= pas; k++) {
    if (!geste || geste.type !== "peindre") return;   // plus de pixels : le geste s'arrête
    const t = pas === 0 ? 0 : k / pas;
    poserCase(Math.round(depart.x + (c.x - depart.x) * t), Math.round(depart.y + (c.y - depart.y) * t));
  }
  if (geste) geste.derniere = c;
}

function majCoordonnees(c) {
  el("coords").hidden = !c;
  if (c) el("coords").textContent = `${c.x}, ${c.y}`;
}

function debutPincement() {
  const [a, b] = [...pointeurs.values()];
  return {
    type: "pincer",
    distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    milieu: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    vue: { ...vue },
  };
}

ecranToile.addEventListener("pointerdown", (ev) => {
  ecranToile.setPointerCapture(ev.pointerId);
  const p = position(ev);
  pointeurs.set(ev.pointerId, p);

  // Deux doigts : on se déplace et on zoome (on annule un dessin qui n'a pas encore commencé)
  if (pointeurs.size === 2) {
    if (geste && geste.minuteur) clearTimeout(geste.minuteur);
    geste = debutPincement();
    return;
  }
  if (pointeurs.size > 2) return;

  const boutonDeplacer = ev.pointerType === "mouse" && ev.button !== 0;
  if (!peutPeindre() || boutonDeplacer) {
    // Quand on ne dessine pas, un doigt déplace la toile ; un simple toucher ouvre un dessin
    geste = { type: "deplacer", depart: p, ox: vue.ox, oy: vue.oy, toucher: !boutonDeplacer };
    return;
  }
  if (ev.pointerType === "touch") {
    // Au doigt, on attend un court instant : si un second doigt arrive, c'est un zoom, pas un dessin
    geste = { type: "attente", depart: p, minuteur: setTimeout(() => { if (geste && geste.type === "attente") commencerPeinture(p); }, 90) };
  } else {
    commencerPeinture(p);
  }
});

ecranToile.addEventListener("pointermove", (ev) => {
  const p = position(ev);
  // Souris sans bouton appuyé : on montre seulement la case visée
  if (!pointeurs.has(ev.pointerId)) {
    if (ev.pointerType === "mouse") {
      caseVisee = caseSous(p);
      majCoordonnees(caseVisee);
      // Quand on ne dessine pas, survoler un dessin montre ce que l'IA lui a dit
      if (!peutPeindre()) choisirDessin(dessinSous(p));
      demanderDessin();
    }
    return;
  }
  pointeurs.set(ev.pointerId, p);
  if (!geste) return;

  if (geste.type === "attente" && Math.hypot(p.x - geste.depart.x, p.y - geste.depart.y) > 8) {
    clearTimeout(geste.minuteur);
    commencerPeinture(geste.depart);
  }
  if (geste.type === "peindre") {
    peindreJusqua(p);
  } else if (geste.type === "deplacer") {
    vue.ox = geste.ox + p.x - geste.depart.x;
    vue.oy = geste.oy + p.y - geste.depart.y;
    vueAuto = false;
    borner();
    demanderDessin();
  } else if (geste.type === "pincer" && pointeurs.size >= 2) {
    const [a, b] = [...pointeurs.values()];
    const milieu = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const echelle = geste.vue.echelle * Math.hypot(a.x - b.x, a.y - b.y) / geste.distance;
    // On repart de la vue du début du geste : la case sous les doigts suit les doigts
    Object.assign(vue, geste.vue);
    vue.ox += milieu.x - geste.milieu.x;
    vue.oy += milieu.y - geste.milieu.y;
    zoomerVers(echelle, milieu.x, milieu.y);
  }
});

function finDuGeste(ev) {
  pointeurs.delete(ev.pointerId);
  // Un toucher sans bouger quand on ne dessine pas : on ouvre (ou on ferme) la bulle d'un dessin
  if (geste && geste.type === "deplacer" && geste.toucher && pointeurs.size === 0 && ev.type === "pointerup") {
    const p = position(ev);
    if (Math.hypot(p.x - geste.depart.x, p.y - geste.depart.y) < 10) choisirDessin(dessinSous(p));
  }
  // Un toucher rapide, sans bouger : on colorie la case touchée
  if (geste && geste.type === "attente") {
    clearTimeout(geste.minuteur);
    commencerPeinture(geste.depart);
  }
  if (pointeurs.size === 0) geste = null;
  else if (geste && geste.type === "pincer") geste = null;   // un doigt reste : on ne dessine pas par erreur
  if (ev.pointerType !== "mouse") demanderDessin();
}
ecranToile.addEventListener("pointerup", finDuGeste);
ecranToile.addEventListener("pointercancel", (ev) => { if (geste) geste.type = "fini"; finDuGeste(ev); });
ecranToile.addEventListener("pointerleave", (ev) => {
  if (ev.pointerType === "mouse" && !pointeurs.size) {
    caseVisee = null;
    majCoordonnees(null);
    if (!peutPeindre()) fermerBulle();
    demanderDessin();
  }
});
ecranToile.addEventListener("contextmenu", (ev) => ev.preventDefault());   // le clic droit sert à se déplacer

// Molette (ou pincement du pavé tactile) : zoom vers le pointeur
ecranToile.addEventListener("wheel", (ev) => {
  ev.preventDefault();
  const p = position(ev);
  zoomerVers(vue.echelle * Math.exp(-ev.deltaY * 0.0018), p.x, p.y);
  caseVisee = caseSous(p);            // la case sous la souris peut changer après le zoom
  majCoordonnees(caseVisee);
}, { passive: false });

// Boutons de zoom
function zoomerAuCentre(facteur) {
  const z = zoneLibre();
  zoomerVers(vue.echelle * facteur, z.x + z.l / 2, z.y + z.h / 2);
}
el("zoom-plus").addEventListener("click", () => zoomerAuCentre(1.5));
el("zoom-moins").addEventListener("click", () => zoomerAuCentre(1 / 1.5));
el("zoom-tout").addEventListener("click", cadrer);

/* ----- Poser un pixel ----- */

// couleur et depuisRefaire servent à « Rétablir » : on repose un trait annulé, dans ses couleurs
function poserCase(x, y, couleur = session && session.couleur, depuisRefaire = false) {
  if (!peutPeindre()) return;
  const i = y * TAILLE + x;

  // Rien ne change si la case a déjà cette couleur et ce propriétaire : on ne gâche pas de pixel
  if (etat.couleurs[i] === couleur && etat.auteurs[i] === session.id) return;

  // On retient ce qu'il y avait avant, la première fois qu'on touche cette case
  if (!(i in session.avant)) session.avant[i] = { couleur: etat.couleurs[i], auteur: etat.auteurs[i] };

  const recouvre = etat.couleurs[i] >= 0 && etat.auteurs[i] !== 0 && etat.auteurs[i] !== session.id;
  // avantCase : ce qu'il y avait juste avant ce pixel-ci (pour l'annuler)
  const pixel = { x, y, couleur, recouvre, trait: session.trait, avantCase: { couleur: etat.couleurs[i], auteur: etat.auteurs[i] } };
  session.tour.push(pixel);
  session.pixels.push(pixel);
  if (!depuisRefaire) session.refaire = [];   // un nouveau trait efface ce qu'on pouvait rétablir

  etat.couleurs[i] = couleur;
  etat.auteurs[i] = session.id;
  session.budget--;
  // Sur la toile partagée, les pixels attendent ici : ils partent quand on montre le dessin à l'IA.
  // Avant ça, on peut annuler et recommencer sans que personne ne le voie.
  if (partage) enAttente.push([x, y, couleur]);
  sauver();
  rafraichir();

  // Plus de pixels : le doigt ne colorie plus, mais on peut encore annuler avant de valider
  if (session.budget === 0) geste = null;
}

/* ----- Annuler et rétablir un trait (avant de montrer le dessin à l'IA) ----- */

function annuler() {
  if (!session || !session.peutDessiner || session.attendIA || session.tour.length === 0) return;
  const trait = session.tour[session.tour.length - 1].trait;
  const retires = [];
  // On défait les pixels du dernier trait, du plus récent au plus ancien
  while (session.tour.length && session.tour[session.tour.length - 1].trait === trait) {
    const p = session.tour.pop();
    const i = p.y * TAILLE + p.x;
    etat.couleurs[i] = p.avantCase.couleur;
    etat.auteurs[i] = p.avantCase.auteur;
    session.pixels.splice(session.pixels.lastIndexOf(p), 1);
    // Ce pixel ne partira plus vers la toile commune
    for (let k = enAttente.length - 1; k >= 0; k--) {
      if (enAttente[k][0] === p.x && enAttente[k][1] === p.y) { enAttente.splice(k, 1); break; }
    }
    if (!session.pixels.some((q) => q.x === p.x && q.y === p.y)) delete session.avant[i];
    session.budget++;
    retires.unshift(p);
  }
  session.refaire.push(retires);
  sauver();
  rafraichir();
}

function refaire() {
  if (!session || !session.peutDessiner || session.attendIA || session.refaire.length === 0) return;
  const trait = session.refaire.pop();
  session.trait++;
  for (const p of trait) poserCase(p.x, p.y, p.couleur, true);
}

el("annuler").addEventListener("click", annuler);
el("refaire").addEventListener("click", refaire);
el("mini-annuler").addEventListener("click", annuler);
el("mini-refaire").addEventListener("click", refaire);
// Au clavier : Ctrl+Z pour annuler, Ctrl+Maj+Z ou Ctrl+Y pour rétablir
document.addEventListener("keydown", (ev) => {
  if (!(ev.ctrlKey || ev.metaKey) || document.body.dataset.vue !== "dessin") return;
  const touche = ev.key.toLowerCase();
  if (touche === "z" && !ev.shiftKey) { ev.preventDefault(); annuler(); }
  else if ((touche === "z" && ev.shiftKey) || touche === "y") { ev.preventDefault(); refaire(); }
});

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
  // Sur la toile partagée, le serveur efface aussi (sauf là où d'autres ont dessiné depuis)
  if (partage && session.jeton) {
    apiToile("POST", { action: "effacer", jeton: session.jeton })
      .then(synchroniser)
      .catch((err) => console.info("Effacement non envoyé :", err.message));
  }
}

async function montrerALIA() {
  if (!session || session.tour.length === 0 || session.attendIA) return;
  session.peutDessiner = false;
  session.attendIA = true;
  session.refaire = [];   // une fois montré, le dessin est validé
  caseVisee = null;
  montrerOutils(false);
  ouvrirPanneau(true);

  const bulle = el("bulle-ia");
  el("offre-ia").hidden = true;
  el("choix-ia").hidden = true;
  el("fin-ia").hidden = true;
  bulle.textContent = "L'IA regarde ton dessin";
  bulle.classList.add("attente");
  rafraichir();
  requestAnimationFrame(cadrer);   // on montre toute la toile pendant que l'IA parle

  // Si l'IA prend son temps, le message d'attente change
  const messages = ["Elle regarde de plus près", "Elle cherche les bons mots"];
  const changeMessage = setInterval(() => {
    if (messages.length) bulle.textContent = messages.shift();
  }, 2500);

  // Les derniers pixels partent vers la toile commune pendant que l'IA regarde
  const [reponse] = await Promise.all([obtenirCommentaire(session.tour), envoyerPixels()]);
  clearInterval(changeMessage);
  session.attendIA = false;
  session.tour = [];
  bulle.classList.remove("attente");
  ouvrirPanneau(true);   // ce que dit l'IA doit se voir, même si on avait fermé le panneau

  // Contenu jugé inapproprié : on efface le dessin et on s'arrête là
  if (reponse.inapproprie) {
    effacerPassant();
    bulle.textContent = reponse.commentaire;
    el("offre-ia").textContent = "Ton dessin a été retiré de la toile.";
    el("offre-ia").hidden = false;
    laisserExplorer(false);
    rafraichir();
    return;
  }

  const texte = reponse.commentaire;
  session.compliments.push(texte);
  if (!complimentsConnus.has(session.id)) complimentsConnus.set(session.id, texte);   // le compliment de son dessin
  if (partage) {
    // Le compliment rejoint l'historique commun
    apiToile("POST", { action: "compliment", jeton: session.jeton, texte })
      .catch((err) => console.info("Compliment non enregistré :", err.message));
  } else {
    etat.passants.find((p) => p.id === session.id).compliments.push(texte);
    sauver();
  }

  bulle.textContent = texte;

  if (session.offre < OFFRES.length) {
    // Il reste une offre : l'IA propose des pixels en plus
    el("offre-ia").textContent = TEXTES_OFFRES[session.offre](OFFRES[session.offre]);
    el("offre-ia").hidden = false;
    el("choix-ia").hidden = false;
  } else {
    // Plus d'offre : l'IA remercie
    laisserExplorer(true);
  }
  rafraichir();
  requestAnimationFrame(cadrer);
}

el("montrer").addEventListener("click", montrerALIA);
el("mini-montrer").addEventListener("click", montrerALIA);

el("oui").addEventListener("click", async () => {
  session.budget += OFFRES[session.offre];
  session.offre++;
  session.peutDessiner = true;
  montrerOutils(true);
  rafraichir();
  // On revient près de son dessin, assez zoomé pour le doigt
  const n = session.pixels.length || 1;
  const cx = session.pixels.reduce((s, p) => s + p.x, 0) / n;
  const cy = session.pixels.reduce((s, p) => s + p.y, 0) / n;
  requestAnimationFrame(() => (session.pixels.length ? approcherPourLeDoigt(cx, cy) : approcherPourLeDoigt()));
  // Sur la toile partagée, c'est le serveur qui accorde les pixels en plus
  if (partage) {
    try {
      const r = await apiToile("POST", { action: "accepter", jeton: session.jeton });
      session.budget = Math.max(0, r.budget - enAttente.length);
      rafraichir();
    } catch (err) {
      console.info("Offre non confirmée par le serveur :", err.message);
    }
  }
});

// Fin du dessin : l'IA dit merci, puis toute la toile s'affiche avec son dessin en avant.
// Rien n'est expliqué : en touchant les autres dessins, le passant lit ce que l'IA leur a dit.
function laisserExplorer(merci) {
  session.peutDessiner = false;
  el("choix-ia").hidden = true;
  if (merci) el("offre-ia").hidden = true;
  el("merci").hidden = !merci;
  el("consigne").textContent = texteConsigne("les autres dessins");
  el("fin-ia").hidden = false;
  surbrillanceParDefaut = merci ? monId : null;   // un dessin retiré n'a plus rien à montrer
  // Sur la toile partagée, on peut retirer son dessin (s'il est encore sur la toile)
  proposerSuppression("supprimer-fin", partage && merci);
  rafraichir();
  requestAnimationFrame(cadrer);
}

el("non").addEventListener("click", () => laisserExplorer(true));
el("terminer").addEventListener("click", terminer);

/* ----- Supprimer son dessin ----- */

// Montre (ou cache) le lien « Supprimer mon dessin », confirmation refermée
function proposerSuppression(idBloc, oui) {
  const bloc = el(idBloc);
  bloc.hidden = !oui;
  bloc.querySelector("[data-demander]").hidden = false;
  bloc.querySelector("[data-confirmer]").hidden = true;
  bloc.querySelector("[data-erreur]").hidden = true;
}

document.querySelectorAll("[data-supprimer]").forEach((bloc) => {
  const demander = bloc.querySelector("[data-demander]");
  const confirmer = bloc.querySelector("[data-confirmer]");
  demander.addEventListener("click", () => {
    demander.hidden = true;
    confirmer.hidden = false;
    confirmer.querySelector("[data-non]").focus();
  });
  confirmer.querySelector("[data-non]").addEventListener("click", () => proposerSuppression(bloc.id, true));
  confirmer.querySelector("[data-oui]").addEventListener("click", () => supprimerMonDessin(bloc));
});

// Le serveur retire les pixels du passant (ce qu'il y avait dessous revient) et son compliment.
// L'appareil retrouve son passage du jour : on revient à l'accueil, avec « Commencer ».
async function supprimerMonDessin(bloc) {
  const boutons = bloc.querySelectorAll("button");
  boutons.forEach((b) => (b.disabled = true));
  try {
    await envoyerPixels();
    await apiToile("POST", { action: "supprimer" });
  } catch (err) {
    console.info("Dessin non supprimé :", err.message);
    bloc.querySelector("[data-erreur]").hidden = false;
    return;
  } finally {
    boutons.forEach((b) => (b.disabled = false));
  }
  complimentsConnus.delete(monId);
  fermerBulle();
  session = null;
  surbrillanceParDefaut = null;
  el("retire").hidden = false;
  afficherVue("accueil");
  rafraichir();
  requestAnimationFrame(cadrer);
  synchroniser();
}

/* ----- QR code : pour faire scanner la page à quelqu'un d'autre ----- */

// Même petite bibliothèque que sur /ecran (version fixée, empreinte vérifiée).
// Elle n'est chargée qu'au premier clic sur « QR code ».
const BIBLIOTHEQUE_QR = {
  src: "https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.js",
  integrity: "sha384-e9EFD6BGC90bkW9aDV5xbbBfzwN7G8YImHao2lfLVKV/hPB0E0go+H3I64h7oHtA",
};
let chargementQR = null;

function chargerBibliothequeQR() {
  if (typeof qrcode === "function") return Promise.resolve();
  if (!chargementQR) {
    chargementQR = new Promise((ok, echec) => {
      const script = document.createElement("script");
      script.src = BIBLIOTHEQUE_QR.src;
      script.integrity = BIBLIOTHEQUE_QR.integrity;
      script.crossOrigin = "anonymous";
      script.onload = ok;
      script.onerror = () => { chargementQR = null; echec(new Error("bibliothèque QR indisponible")); };
      document.head.appendChild(script);
    });
  }
  return chargementQR;
}

// Le QR code mène à la page pour dessiner
function dessinerQR(adresse) {
  const qr = qrcode(0, "M");
  qr.addData(adresse);
  qr.make();
  const n = qr.getModuleCount(), marge = 3, t = 8;   // marge blanche autour, pour que les téléphones le lisent bien
  const c = document.createElement("canvas");
  c.width = c.height = (n + 2 * marge) * t;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#161616";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) ctx.fillRect((x + marge) * t, (y + marge) * t, t, t);
  }
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", "QR code vers " + adresse);
  el("qr-code").replaceChildren(c);
}

async function ouvrirQR() {
  const adresse = new URL("/", window.location.href).href;
  el("adresse-qr").textContent = adresse.replace(/^https?:\/\//, "").replace(/\/$/, "");
  fermerBulle();
  el("fenetre-qr").hidden = false;
  el("fermer-qr").focus();
  try {
    await chargerBibliothequeQR();
    dessinerQR(adresse);
    el("qr-code").hidden = false;
  } catch (err) {
    console.info("QR code indisponible :", err.message);
    el("qr-code").hidden = true;   // l'adresse en clair suffit
  }
}

function fermerQR() {
  if (el("fenetre-qr").hidden) return;
  el("fenetre-qr").hidden = true;
  el("montrer-qr").focus();
}

el("montrer-qr").addEventListener("click", ouvrirQR);

// « Toile seule » : on enlève le voile et les bulles, et le panneau se ferme pour laisser la place
function voirToileSeule(oui) {
  toileSeule = oui;
  el("toile-seule").setAttribute("aria-pressed", String(oui));
  if (oui) { fermerBulle(); ouvrirPanneau(false); }
  demanderDessin();
}
el("toile-seule").addEventListener("click", () => voirToileSeule(!toileSeule));
el("fermer-qr").addEventListener("click", fermerQR);
el("fenetre-qr").addEventListener("click", (ev) => { if (ev.target === ev.currentTarget) fermerQR(); });   // clic à côté
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") fermerQR(); });

/* ----- Fin et nouveau passant ----- */

el("commencer").addEventListener("click", nouveauPassant);

function terminer() {
  session = null;
  afficherVue("fin");
  requestAnimationFrame(cadrer);   // la toile commune reste visible, avec ton dessin dedans
}

el("nouveau").addEventListener("click", nouveauPassant);

// La consigne discrète : toucher (téléphone) ou survoler (souris) les dessins
function texteConsigne(quoi) {
  return (ecranTactile ? "Touche " : "Passe la souris sur ") + quoi + " pour lire ce que l'IA leur a dit.";
}

// Cet appareil a déjà dessiné aujourd'hui (c'est le serveur qui le dit) : on ne propose plus de dessiner.
// La toile entière reste visible, son dessin en avant, et on peut toucher les dessins.
// moi : { id } envoyé par le serveur
function montrerDeja(moi) {
  session = null;
  if (moi) monId = moi.id;
  el("deja-consigne").textContent = texteConsigne("les dessins");
  surbrillanceParDefaut = monId;
  proposerSuppression("supprimer-deja", etat.auteurs.includes(monId));
  afficherVue("deja");
  rafraichir();
  requestAnimationFrame(cadrer);
}

el("reinitialiser").addEventListener("click", () => {
  try { localStorage.removeItem(CLE_STOCKAGE); } catch (err) { /* rien */ }
  etat = etatVide();
  semer(etat);
  sauver();
  session = null;
  afficherVue("accueil");
  rafraichir();
  requestAnimationFrame(cadrer);
});

// Quand la taille de l'écran ou du panneau change, on recadre (sauf si la personne a zoomé elle-même)
function surRedimensionnement() {
  if (vueAuto) cadrer();
  else { borner(); demanderDessin(); }
}
window.addEventListener("resize", surRedimensionnement);
window.addEventListener("resize", majApercu);   // la taille des petits outils change avec la largeur
if (window.ResizeObserver) new ResizeObserver(surRedimensionnement).observe(experience);

/* ========== 8. Démarrage ========== */

construirePalette();
cadrer();
rafraichir();
demarrerPartage();
