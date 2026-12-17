"use strict";

/*
  Page d'admin de Lovely.
  Le mot de passe est vérifié par le serveur (/api/admin) à chaque action.
  Il est gardé dans sessionStorage : il s'efface quand on ferme l'onglet.
*/

const TAILLE = 64;
const FOND_TOILE = "#f7f5fa";   // --papier dans marque.css
const COULEURS = ["#1a1a1a", "#ffffff", "#e4572e", "#f3a712", "#f6d743", "#4c956c", "#2e5eaa", "#7b4fa0"];
const CLE_MOT_DE_PASSE = "tout-est-beau-admin";

const el = (id) => document.getElementById(id);
let motDePasse = sessionStorage.getItem(CLE_MOT_DE_PASSE) || "";
let toile = null;          // { couleurs, auteurs } lus sur /api/toile
let etat = null;           // { passants, cases, ferme, compliments } lus sur /api/admin
let choisi = 0;            // numéro du passant dont le dessin est sélectionné
let minuteur = null;

/* ---------- Appels au serveur ---------- */

async function admin(action, donnees = {}) {
  const reponse = await fetch("/api/admin", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-mot-de-passe": motDePasse },
    body: JSON.stringify({ action, ...donnees }),
  });
  const corps = await reponse.json().catch(() => ({}));
  if (reponse.status === 401) {
    deconnecter("Mot de passe incorrect.");
    throw new Error("non autorisé");
  }
  if (!reponse.ok) throw new Error(corps.erreur || "Erreur " + reponse.status);
  return corps;
}

async function lireToile() {
  const reponse = await fetch("/api/toile", { cache: "no-store" });
  if (!reponse.ok) throw new Error("La toile ne répond pas");
  return reponse.json();
}

/* ---------- Connexion ---------- */

el("connexion").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  motDePasse = el("mot-de-passe").value;
  el("erreur-connexion").textContent = "";
  try {
    etat = await admin("etat");
  } catch (err) {
    if (err.message !== "non autorisé") el("erreur-connexion").textContent = err.message;
    return;
  }
  sessionStorage.setItem(CLE_MOT_DE_PASSE, motDePasse);
  ouvrirTableau();
});

function deconnecter(message = "") {
  motDePasse = "";
  sessionStorage.removeItem(CLE_MOT_DE_PASSE);
  clearInterval(minuteur);
  el("tableau").hidden = true;
  el("connexion").hidden = false;
  el("mot-de-passe").value = "";
  el("erreur-connexion").textContent = message;
}
el("deconnexion").addEventListener("click", () => deconnecter());

function ouvrirTableau() {
  el("connexion").hidden = true;
  el("tableau").hidden = false;
  actualiser();
  clearInterval(minuteur);
  minuteur = setInterval(() => { if (!document.hidden) actualiser(); }, 5000);
}

/* ---------- Affichage ---------- */

async function actualiser() {
  try {
    [etat, toile] = await Promise.all([admin("etat"), lireToile()]);
  } catch (err) {
    if (err.message !== "non autorisé") dire(err.message);
    return;
  }
  afficher();
}

function afficher() {
  const pourcent = Math.round((etat.cases / (TAILLE * TAILLE)) * 100);
  el("chiffres").innerHTML =
    `<strong>${etat.passants}</strong> passants, <strong>${etat.cases}</strong> cases colorées sur ${TAILLE * TAILLE} (${pourcent} %), ` +
    `<strong>${etat.compliments.length}</strong> compliments, ` +
    `<strong>${etat.appareilsDuJour || 0}</strong> ${etat.appareilsDuJour > 1 ? "appareils ont" : "appareil a"} dessiné aujourd'hui. ` +
    (etat.ferme ? "<strong>La toile est fermée</strong> aux nouveaux passants." : "La toile est ouverte.");

  el("fermer").textContent = etat.ferme ? "Rouvrir la toile" : "Fermer la toile aux nouveaux passants";

  // Liste des compliments, le plus récent en haut
  const liste = el("compliments");
  liste.replaceChildren(...etat.compliments.map((c) => {
    const li = document.createElement("li");
    const texte = document.createElement("p");
    const qui = document.createElement("span");
    qui.className = "qui";
    qui.textContent = "Passant n°" + c.id;
    texte.append(qui, c.texte);   // textContent : le texte de l'IA n'est jamais lu comme du HTML
    const bouton = document.createElement("button");
    bouton.className = "btn secondaire";
    bouton.type = "button";
    bouton.textContent = "Supprimer";
    bouton.addEventListener("click", () => supprimerCompliment(c, bouton));
    li.append(texte, bouton);
    return li;
  }));
  if (!etat.compliments.length) liste.innerHTML = "<li>Aucun compliment pour l'instant.</li>";

  dessinerApercu();
  afficherSelection();
}

// La toile en grand ; si un dessin est choisi, le reste est estompé
function dessinerApercu(canvas = el("apercu"), avecSelection = true) {
  const ctx = canvas.getContext("2d");
  const t = canvas.width / TAILLE;
  ctx.fillStyle = FOND_TOILE;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!toile) return;
  toile.couleurs.forEach((c, i) => {
    if (c < 0) return;
    ctx.fillStyle = COULEURS[c];
    ctx.fillRect((i % TAILLE) * t, Math.floor(i / TAILLE) * t, t, t);
  });
  if (!avecSelection || !choisi) return;
  ctx.fillStyle = "rgba(247, 245, 250, .75)";
  toile.auteurs.forEach((a, i) => {
    if (a !== choisi) ctx.fillRect((i % TAILLE) * t, Math.floor(i / TAILLE) * t, t, t);
  });
}

function afficherSelection() {
  const nb = choisi && toile ? toile.auteurs.filter((a) => a === choisi).length : 0;
  if (choisi && nb === 0) choisi = 0;   // le dessin a disparu (effacé ou recouvert)
  el("selection-texte").textContent = choisi
    ? `Passant n°${choisi} : ${nb} ${nb > 1 ? "cases visibles" : "case visible"}.`
    : "Aucun dessin choisi.";
  el("effacer-passant").hidden = !choisi;
}

function dire(texte) {
  el("message").textContent = texte;
}

/* ---------- Actions ---------- */

el("apercu").addEventListener("click", (ev) => {
  if (!toile) return;
  const r = ev.currentTarget.getBoundingClientRect();
  const x = Math.floor(((ev.clientX - r.left) / r.width) * TAILLE);
  const y = Math.floor(((ev.clientY - r.top) / r.height) * TAILLE);
  if (x < 0 || y < 0 || x >= TAILLE || y >= TAILLE) return;
  const auteur = toile.auteurs[y * TAILLE + x];
  choisi = toile.couleurs[y * TAILLE + x] >= 0 && auteur !== choisi ? auteur : 0;   // recliquer désélectionne
  dessinerApercu();
  afficherSelection();
});

el("effacer-passant").addEventListener("click", async (ev) => {
  if (!confirm(`Effacer tous les pixels du passant n°${choisi} ?`)) return;
  await agir(ev.currentTarget, async () => {
    const { effaces } = await admin("effacer-passant", { id: choisi });
    dire(`Dessin du passant n°${choisi} effacé (${effaces} cases).`);
    choisi = 0;
  });
});

el("fermer").addEventListener("click", async (ev) => {
  await agir(ev.currentTarget, async () => {
    const { ferme } = await admin("fermer", { ferme: !etat.ferme });
    dire(ferme ? "Toile fermée : les passants peuvent la regarder, pas dessiner." : "Toile rouverte.");
  });
});

el("vider").addEventListener("click", async (ev) => {
  if (!confirm("Vider toute la toile ? Les pixels et les compliments seront effacés.")) return;
  await agir(ev.currentTarget, async () => {
    await admin("effacer-toile", { exemples: false });
    choisi = 0;
    dire("Toile vidée.");
  });
});

el("exemples").addEventListener("click", async (ev) => {
  if (!confirm("Tout effacer et remettre les dessins d'exemple ?")) return;
  await agir(ev.currentTarget, async () => {
    await admin("effacer-toile", { exemples: true });
    choisi = 0;
    dire("Toile remise à zéro avec les dessins d'exemple.");
  });
});

el("oublier-appareils").addEventListener("click", async (ev) => {
  if (!confirm("Effacer les appareils enregistrés ? Tous les appareils pourront redessiner. La toile ne change pas.")) return;
  await agir(ev.currentTarget, async () => {
    const { oublies } = await admin("oublier-appareils");
    dire(`${oublies} ${oublies > 1 ? "appareils effacés" : "appareil effacé"} : tout le monde peut redessiner.`);
  });
});

async function supprimerCompliment(c, bouton) {
  if (!confirm(`Supprimer ce compliment au passant n°${c.id} ?`)) return;
  await agir(bouton, async () => {
    await admin("supprimer-compliment", { entree: c.entree });
    dire("Compliment supprimé.");
  });
}

// Image de la toile, 1024 x 1024, sans l'estompage de la sélection
el("telecharger").addEventListener("click", () => {
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  dessinerApercu(c, false);
  const lien = document.createElement("a");
  lien.download = "tout-est-beau-" + new Date().toISOString().slice(0, 10) + ".png";
  lien.href = c.toDataURL("image/png");
  lien.click();
});

// Désactive le bouton pendant l'action, affiche l'erreur s'il y en a une, puis relit tout
async function agir(bouton, action) {
  bouton.disabled = true;
  try {
    await action();
  } catch (err) {
    if (err.message !== "non autorisé") dire(err.message);
  }
  bouton.disabled = false;
  await actualiser();
}

/* ---------- Démarrage ---------- */

if (motDePasse) {
  // Déjà connecté dans cet onglet : on vérifie que le mot de passe marche toujours
  admin("etat").then((e) => { etat = e; ouvrirTableau(); }).catch(() => {});
}
