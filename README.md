# مصحف التدبر · Mushaf Tadabbur

Application web simple pour **lire le Coran** (texte arabe en rasm uthmani) et **comprendre chaque verset** grâce au tafsir.

## Fonctionnalités

- Les 114 sourates en écriture uthmani
- Deux modes de lecture : **verset par verset** ou **pages du Mushaf** (604 pages du Mushaf de Médine, avec juz', hizb et quarts de hizb ; glisser du doigt pour tourner les pages)
- Tafsir sous chaque verset : **Al-Muyassar** (par défaut), **As-Sa'di**, **Ibn Kathir**
- Récitation verset par verset avec enchaînement automatique et 10 récitateurs au choix (Saad Al-Ghamdi, Maher Al-Muaiqly, Abdul Basit, Al-Husary, Yasser Ad-Dossari, Al-Minshawi, Ash-Shuraym, Ash-Shatri, Hani Ar-Rifai, At-Tablawi) ; reprise de l'écoute depuis l'accueil
- Son de page tournée (réglable), ordre des sourates 1 → 114 ou 114 → 1
- **Statistiques** : versets lus (comptés automatiquement), versets écoutés, temps de lecture, hassanates estimées, série de jours, graphique
- **Mémorisation** : masquer et révéler les mots, répétition audio, petit quiz, **التسميع** (récitation au micro vérifiée mot à mot, deux moteurs : « سريع » via la reconnaissance vocale du navigateur, « دقيق » via le modèle Tarteel whisper-base-ar-quran exécuté sur l'appareil), suivi des sourates mémorisées et rappels de révision
- **توقفت هنا** : marque le verset où tu t'es arrêté (un seul à la fois)
- Marque-pages multiples (**علامة**)
- Recherche par mot ou par référence (ex. `2:255`)
- Mode nuit et taille du texte réglable

Tout est enregistré dans le navigateur (localStorage). Aucun compte, aucun serveur.

## Utilisation

Ouvre l'adresse GitHub Pages du projet. Sur téléphone, ajoute-la à l'écran d'accueil pour l'utiliser comme une application.

## Structure

| Dossier / fichier | Contenu |
|---|---|
| `index.html` | Structure HTML de l'application (PWA) |
| `css/app.css` | Styles complets (thèmes clair/sombre, Mushaf, Hifz, lecteur) |
| `js/quran-data.js` | Métadonnées des 114 sourates, 604 pages, juz' et hizb |
| `js/audio-engine.js` | Moteur de récitation Web Audio API + continuité écran verrouillé |
| `js/app.js` | Logique applicative (lecture, tafsir, recherche, Hifz, statistiques) |
| `sw.js` | Service Worker (cache hors-ligne PWA) |
| `s/` | Texte arabe de chaque sourate |
| `tm/`, `ts/`, `tk/` | Tafsirs Al-Muyassar, As-Sa'di et Ibn Kathir |
| `m1/`, `qf/` | Mise en page et polices KFGQPC V1 du Mushaf de Médine |
| `quran.json` | Texte complet utilisé pour la recherche |

## Sources

- Texte uthmani : [The Noble Qur'an Encyclopedia](https://quranenc.com), via le paquet npm `quran-json`
- Tafsirs : [spa5k/tafsir_api](https://github.com/spa5k/tafsir_api)
- Pages, juz' et hizb : paquet npm [`quran-meta`](https://www.npmjs.com/package/quran-meta)
- Police : Amiri Quran (licence SIL OFL, voir `fonts/`)
- Audio : [EveryAyah.com](https://everyayah.com) (fichiers verset par verset)
- Reconnaissance « دقيق » : [tarteel-ai/whisper-base-ar-quran](https://huggingface.co/tarteel-ai/whisper-base-ar-quran) (Apache-2.0), export ONNX [iqbalaesthetic/Basira](https://huggingface.co/iqbalaesthetic/Basira), via [Transformers.js](https://huggingface.co/docs/transformers.js)

## Mushaf de Médine

Le mode page utilise les polices officielles du Complexe du Roi Fahd (QPC V1, une police par page, dossier `qf/`) et la mise en page ligne par ligne des 604 pages (dossier `m1/`, tirée du jeu de données [zonetecde/mushaf-layout](https://github.com/zonetecde/mushaf-layout), d'après Quran.com). Les polices sont distribuées gratuitement par le Complexe du Roi Fahd ([conditions](http://dm.qurancomplex.gov.sa/copyright-2/)).
