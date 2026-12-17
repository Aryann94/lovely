"use strict";

/*
  L'écran de l'abribus (/ecran)
  -----------------------------
  La toile commune en grand, le QR code pour venir dessiner, et les compliments
  de l'IA qui défilent. Quand un compliment s'affiche, son dessin s'éclaire un instant.
  La page relit la toile toutes les 2,5 secondes, comme les téléphones.
*/

const TAILLE = 64;
const FOND_TOILE = "#f7f5fa";   // --papier dans marque.css
const COULEURS = ["#1a1a1a", "#ffffff", "#e4572e", "#f3a712", "#f6d743", "#4c956c", "#2e5eaa", "#7b4fa0"];
const RAFRAICHISSEMENT = 2500;   // la toile
const INTERVALLE_COMPLIMENT = 7000;   // un compliment arrive toutes les 7 secondes
const DUREE_ECLAIRAGE = 3000;    // le dessin reste éclairé 3 secondes
const VISIBLES = 10;             // compliments gardés dans la colonne

const el = (id) => document.getElementById(id);
const canvas = el("toile");

let toile = { couleurs: new Array(TAILLE * TAILLE).fill(-1), auteurs: new Array(TAILLE * TAILLE).fill(0) };
let compliments = [];            // les 20 derniers, le plus récent d'abord : { id, texte }
const dejaMontres = new Set();   // compliments déjà passés dans la colonne depuis l'ouverture de la page
let prochainDansLaBoucle = 0;    // position dans la boucle (du plus ancien au plus récent)
let eclairage = null;            // { id, debut } : le dessin éclairé en ce moment

/* ---------- La toile ---------- */

function dessiner() {
  const cadre = el("cadre-toile").getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const largeur = Math.round(cadre.width * dpr), hauteur = Math.round(cadre.height * dpr);
  if (canvas.width !== largeur || canvas.height !== hauteur) {
    canvas.width = largeur;
    canvas.height = hauteur;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cadre.width, cadre.height);

  // La toile carrée, la plus grande possible, centrée (avec des cases d'un nombre entier de pixels)
  const cote = Math.floor(Math.min(cadre.width, cadre.height) / TAILLE) * TAILLE;
  const e = cote / TAILLE;
  const ox = Math.round((cadre.width - cote) / 2), oy = Math.round((cadre.height - cote) / 2);
  ctx.fillStyle = FOND_TOILE;
  ctx.fillRect(ox, oy, cote, cote);
  toile.couleurs.forEach((c, i) => {
    if (c < 0) return;
    ctx.fillStyle = COULEURS[c];
    ctx.fillRect(ox + (i % TAILLE) * e, oy + Math.floor(i / TAILLE) * e, e, e);
  });

  // Le dessin du compliment qui vient d'arriver : les autres s'effacent un instant
  if (!eclairage) return;
  const t = (performance.now() - eclairage.debut) / DUREE_ECLAIRAGE;
  if (t >= 1) { eclairage = null; return; }
  const force = Math.min(1, t * 5, (1 - t) * 4);   // monte vite, reste, redescend
  ctx.fillStyle = `rgba(247, 245, 250, ${0.78 * force})`;
  let xmin = TAILLE, xmax = -1, ymin = TAILLE, ymax = -1;
  toile.couleurs.forEach((c, i) => {
    if (c < 0) return;
    const x = i % TAILLE, y = Math.floor(i / TAILLE);
    if (toile.auteurs[i] === eclairage.id) {
      xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
    } else {
      ctx.fillRect(ox + x * e, oy + y * e, e, e);
    }
  });
  // Un cadre violet autour du dessin
  if (xmax >= 0) {
    ctx.strokeStyle = `rgba(169, 139, 255, ${force})`;   // violet clair de la marque
    ctx.lineWidth = Math.max(2, e / 4);
    const marge = e * 0.8;
    ctx.strokeRect(ox + xmin * e - marge, oy + ymin * e - marge, (xmax - xmin + 1) * e + 2 * marge, (ymax - ymin + 1) * e + 2 * marge);
  }
  requestAnimationFrame(dessiner);
}

function eclairer(id) {
  const enCours = eclairage !== null;
  eclairage = { id, debut: performance.now() };
  if (!enCours) requestAnimationFrame(dessiner);
}

/* ---------- Les compliments qui défilent ---------- */

const cleDe = (c) => c.id + "|" + c.texte;

// Le prochain compliment à montrer : d'abord ceux qui viennent d'arriver, sinon la boucle des 20 derniers
function choisirProchain() {
  if (!compliments.length) return null;
  const nouveaux = compliments.filter((c) => !dejaMontres.has(cleDe(c)));
  if (nouveaux.length) return nouveaux[nouveaux.length - 1];   // le plus ancien des nouveaux
  const boucle = compliments.slice().reverse();                 // du plus ancien au plus récent
  const c = boucle[prochainDansLaBoucle % boucle.length];
  prochainDansLaBoucle++;
  return c;
}

function ajouterEnHaut(c, { anime = true } = {}) {
  const li = document.createElement("li");
  const texte = document.createElement("p");
  texte.className = "texte";
  texte.textContent = c.texte;   // textContent : le texte n'est jamais lu comme du HTML
  const qui = document.createElement("p");
  qui.className = "qui";
  qui.textContent = "à passant n°" + c.id;
  li.append(texte, qui);
  li.dataset.cle = cleDe(c);
  const liste = el("defile");
  liste.prepend(li);
  while (liste.children.length > VISIBLES) liste.lastElementChild.remove();
  dejaMontres.add(cleDe(c));
  if (anime) {
    li.classList.add("arrive");
    setTimeout(() => li.classList.add("eteint"), DUREE_ECLAIRAGE);
    eclairer(c.id);
  }
}

function montrerSuivant() {
  if (document.hidden) return;
  const c = choisirProchain();
  if (c) ajouterEnHaut(c);
}

function majCompteur(nombre) {
  el("compteur").textContent = `Compliments : ${nombre} · Critiques : 0`;
}

/* ---------- Lecture du serveur ---------- */

async function lire(parametres = "") {
  const reponse = await fetch("/api/toile" + parametres, { cache: "no-store" });
  if (!reponse.ok) throw new Error("réponse " + reponse.status);
  return reponse.json();
}

async function lireToile() {
  if (document.hidden) return;
  try {
    const donnees = await lire();
    toile = { couleurs: donnees.couleurs, auteurs: donnees.auteurs };
    el("qr-invitation").textContent = donnees.ferme ? "Toile fermée pour le moment" : "Scanne pour dessiner";
    if (!eclairage) dessiner();
  } catch (err) {
    console.info("Toile indisponible, on réessaie :", err.message);
  }
}

async function lireCompliments() {
  if (document.hidden) return;
  try {
    const donnees = await lire("?compliments=1");
    compliments = donnees.liste;
    majCompteur(donnees.nombre);
    // Un compliment retiré (dessin supprimé par son passant, ou par l'équipe) quitte aussi la colonne
    const encore = new Set(compliments.map(cleDe));
    [...el("defile").children].forEach((li) => { if (!encore.has(li.dataset.cle)) li.remove(); });
  } catch (err) {
    console.info("Compliments indisponibles, on réessaie :", err.message);
  }
}

/* ---------- QR code : il mène à la page pour dessiner (pas à cet écran) ---------- */

function dessinerQR() {
  const adresse = new URL("/", window.location.href).href;
  // Coupure possible après chaque point (espace invisible), jamais au milieu d'un mot
  el("adresse").textContent = adresse.replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/\./g, ".\u200B");
  if (typeof qrcode !== "function") { el("qr").hidden = true; return; }   // bibliothèque absente : l'adresse suffit
  const qr = qrcode(0, "M");
  qr.addData(adresse);
  qr.make();
  const n = qr.getModuleCount();
  const c = document.createElement("canvas");
  c.width = c.height = n * 4;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#161616";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) ctx.fillRect(x * 4, y * 4, 4, 4);
  }
  el("qr").replaceChildren(c);
}

/* ---------- Démarrage ---------- */

async function demarrer() {
  dessinerQR();
  await Promise.all([lireToile(), lireCompliments()]);
  // La colonne commence remplie avec les derniers compliments, sans animation
  compliments.slice(0, 6).reverse().forEach((c) => ajouterEnHaut(c, { anime: false }));
  compliments.forEach((c) => dejaMontres.add(cleDe(c)));
  setInterval(lireToile, RAFRAICHISSEMENT);
  setInterval(lireCompliments, RAFRAICHISSEMENT * 2);
  setInterval(montrerSuivant, INTERVALLE_COMPLIMENT);
  setTimeout(montrerSuivant, 1500);
}

window.addEventListener("resize", () => { if (!eclairage) dessiner(); });
demarrer();
