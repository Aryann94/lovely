# Lovely

Une toile commune en pixels, affichée dans un abribus. On scanne le QR code, on dessine 20 pixels sur son téléphone, et une IA trouve le dessin beau. Elle trouve tous les dessins beaux : en touchant les dessins des autres, on lit ce qu'elle leur a dit.

Projet d'atelier du master Design d'interfaces interactives, Paris 8.

Site : https://lovely-paris8.vercel.app

## Les pages

- `/` : l'expérience de dessin (téléphone et ordinateur)
- `/ecran` : l'écran de l'abribus, avec la toile, le QR code et les compliments qui défilent
- `/admin` : effacer la toile, un dessin ou un compliment (protégée par mot de passe)

## Comment c'est fait

- HTML, CSS et JavaScript, sans framework ni compilation.
- Les fonctions serveur sont dans `api/` (Vercel, Node.js).
- L'IA est Gemini (offre gratuite de Google). Si elle ne répond pas, des compliments préécrits prennent le relais.
- La toile est stockée dans Upstash Redis. Si Redis ne répond pas, chaque téléphone garde sa propre toile.
- Un seul dessin par appareil et par jour.

## Lancer en local

Avec la [CLI Vercel](https://vercel.com/docs/cli) :

```
vercel dev
```

Les clés vont dans un fichier `.env.local`, jamais commité :

```
GEMINI_API_KEY=...
GEMINI_MODEL=...
ADMIN_MOT_DE_PASSE=...
KV_REST_API_URL=...
KV_REST_API_TOKEN=...
```

## Mettre en ligne

Un push sur `main` redéploie le site sur Vercel. Les mêmes variables sont à renseigner dans Vercel, dans Settings > Environment Variables.

## Licences

Polices Geist et Geist Pixel (OFL), icônes [Pixelarticons](https://pixelarticons.com/free/) (MIT).
