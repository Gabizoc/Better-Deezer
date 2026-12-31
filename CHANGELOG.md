# Journal des versions

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et les numéros suivent [SemVer](https://semver.org/lang/fr/).

## [Non publié]

## [1.4.0] - 2027-01-01

### Ajouté
- **Drop planifié** (module) : le drop d'un titre tombe pile à l'heure choisie, par exemple minuit. Un bouton dans la barre de lecture ouvre le panneau : choisir le titre en cours, marquer le drop à l'oreille (ou partir de l'estimation faite d'après les paroles), le placer au curseur ou le taper, régler l'heure, qui reste modifiable. D'ici là, les titres de la file s'enchaînent en fondu et sont écourtés si besoin. Chaque drop réglé est enregistré et se reprend dans la liste *Drops enregistrés*. *Planifier le drop* est aussi dans les menus « ⋯ » des titres, albums, playlists, artistes et du lecteur ; pour un album, une playlist ou un artiste, le panneau demande quel titre. Une carte présente la fonction une seule fois.
- **Décompte en plein écran** : dans la vue En écoute (avec la pochette floutée conservée en fond), un décompte animé s'affiche en bas à droite dès qu'un drop est planifié ; seuls les chiffres qui changent glissent. La croix de fermeture et le curseur se masquent après 2,5 s sans mouvement sur ordinateur. La vue s'ouvre seule pour la dernière minute, compte les 15 dernières secondes en grand (montée en puissance à partir de 10 s, accent or sur 3-2-1), puis fête l'heure avec feux d'artifice, flash doré et confettis aux couleurs festives (« Bonne année » au Nouvel An) toujours sur la pochette en fond. Il marche avec tous les titres, et aussi sans drop : la musique n'est alors pas touchée.

### Modifié
- Vue En écoute : la source des paroles n'est plus écrite sous les paroles.

## [1.3.2] - 2026-12-23

### Ajouté
- **Nouvelles versions** : une carte dans Deezer prévient quand une version est sortie. Dans l'application Windows, *Mettre à jour* l'installe après vérification des sommes SHA-256, puis recharge Deezer ; si l'installation échoue, la carte donne la commande `better-deezer update` à copier. Le userscript et l'extension chargée à la main ouvrent le bon fichier. L'extension du Chrome Web Store, que le navigateur met à jour, n'affiche rien et ne fait aucune requête.
- *Réglages › À propos › Mises à jour* : vérifier tout de suite, ou ne plus être prévenu. La vérification demande la dernière version à GitHub, une fois par jour au plus.

### Modifié
- Application Windows : l'installation et `better-deezer update` téléchargent un seul fichier, `better-deezer-windows.zip`, vérifié par sa somme SHA-256, au lieu de six.
- Pages des versions sur GitHub : les nouveautés d'abord, puis comment mettre à jour et installer.
- Application Windows : `patch.ps1` remplace le correctif posé par une version plus ancienne. La première mise à jour vers cette version ferme et rouvre Deezer.

### Corrigé
- `better-deezer update` échouait (*Get-FileHash* introuvable) quand la commande était lancée depuis PowerShell 7.
- Application Windows : l'installation s'arrêtait sur un compte Windows où aucun programme ne démarre encore à l'ouverture de session.
- Application Windows : le bouton Accueil à côté de la recherche ne réagissait ni au survol ni au clic. La barre du haut sert à déplacer la fenêtre et captait la souris ; le bouton en est maintenant exclu.

## [1.3.1] — 2026-12-19

### Ajouté
- Vue En écoute : un cœur à côté de *Suivant*. C'est celui de Deezer, piloté depuis la vue : il reste synchronisé avec le cœur du lecteur.
- **Tri des playlists** (module, coupé par défaut) : un menu au-dessus des grilles de playlists des résultats de recherche — ordre Deezer, nom (A–Z, Z–A), fans, nombre de titres, durée, les plus récentes, mises à jour récemment. Les cartes ne bougent pas dans le DOM : chacune reçoit un `order` CSS, le tri est donc visuel. Durée et dates viennent de l'API publique de Deezer, seulement tant qu'un de ces trois tris est choisi.

### Modifié
- Vue En écoute : « Pourquoi ce titre ? », *Moins comme ça* et *Plus comme ça* n'y sont plus. Ils restent dans la barre de lecture (− / +, `Maj −` / `Maj +`, survol du titre) et dans la page de mix.
- README (anglais et français) : captures prises sur deezer.com (page de mix en sombre et en clair, menu d'un titre, page d'artiste, réglages des recommandations) et section Mix Better Deezer réécrite ; `test/record-readme-shots.mjs` les refait.

### Corrigé
- **Barre latérale dépliée** : le bloc du haut (Accueil, Explorer) n'est plus écrasé par une longue bibliothèque, et un menu ouvert dans la page (le tri de la bibliothèque) n'est plus coupé sous la barre.
- *Réglages › Recommandations* : la description du Mix parlait encore d'une « carte » sur l'accueil, au lieu des sections.

## [1.3.0] — 2026-12-06

### Ajouté
- **Mix Better Deezer** : des mix composés sur votre appareil, d'après ce que vous écoutez, passez et aimez. « Mix Better Deezer depuis ce titre / cet artiste » dans les menus des titres, un bouton sur les pages d'artistes. Lus par lots de 20 dans la file de Deezer ; la suite arrive quand il reste 3 titres.
- Le Mix Better Deezer s'intègre à l'accueil de Deezer : trois sections comme les siennes (*Pour toi*, *Tes mix du jour*, *Selon l'ambiance*), marquées du petit « b en orbite », à masquer ou ranger comme les autres. Les mix sont préparés à l'avance et partent aussitôt ; la tuile en cours montre un égaliseur et « En lecture · 14/20 » ; *Reprendre votre mix* est une tuile ; Familier ↔ Découverte et *Arrêter après ce lot* sont dans le `⋯` de *Pour toi*.
- Dans la barre de lecture, *Moins comme ça* / *Plus comme ça* pour les titres de mix (`Maj −` / `Maj +`), et « Pourquoi ce titre ? » au survol du titre.
- « Mix Better Deezer depuis cet album / cette playlist » dans les menus des cartes ; premiers pas avec les artistes du top Deezer à toucher.
- **Page de mix** : un clic sur une tuile ouvre le mix comme une playlist Deezer, dans l'application. Retour la ferme, Avancer la rouvre, Échap ou Accueil la ferment. Le bouton rond de la tuile (ou Espace) lance toujours la lecture directement.
- Les pochettes des *Mix du jour* mettent en avant les photos des artistes, en grand, et prennent la couleur de l'artiste principal : chaque mix a la sienne.
- Chaque pochette d'ambiance retrouve son icône (feuille, cible, éclair, cotillons, lune), comme *Pour toi*, *Découverte*, *Redécouverte* et *Semaine* ; un seul corps de titre dans le carrousel, les mots longs se coupent (« Concen-tration ») au lieu de rapetisser.
- La page d'un mix est la même que la page playlist de Deezer : même en-tête, mêmes boutons, mêmes colonnes, même menu, mesurés sur la vraie page. Tout y marche comme chez Deezer : double-clic ou Entrée, lecture depuis la pochette, pause, tri des colonnes, titres explicites masqués aussi dans ce qui joue, cases à cocher et actions groupées, chaque entrée du menu (écouter juste après, file d'attente, favoris, ajouter à une playlist, partager, album, artiste).
- Le cœur et « Ajouter à une playlist » de la page de mix écrivent sur votre compte Deezer, uniquement à votre clic : ce sont les seules écritures.
- « **Pourquoi ce titre ?** » dans la vue En écoute pour chaque titre d'un mix (« Proche de Niska et Dadju, que vous écoutez souvent le soir · trouvé par Deezer »).
- **Journal d'écoute** local (IndexedDB, sur cet appareil seulement) : écoutes complètes, titres passés, coups de cœur, heure et source. Vos coups de cœur Deezer l'amorcent au premier lancement ; sans historique, le mix demande 3 artistes.
- Le moteur apprend de vos réactions (régression logistique en ligne) et dose ses sources selon ce qui vous plaît (échantillonnage de Thompson, par moment de la journée).
- *Réglages › Recommandations* : curseur Familier ↔ Découverte, sources, **tableau de bord** (titres passés dans vos mix et dans le Flow, découvertes aimées, artistes du moment), export / import / effacement des données.
- **ListenBrainz** en option (coupé par défaut) : artistes proches, radios et tags des données libres de MetaBrainz. Une question discrète sous *Pour toi* après 3 mix, un interrupteur dans les réglages ; coupé, aucune requête vers MetaBrainz.
- Le mix réagit à la session : deux titres d'un artiste passés vite, et il disparaît des lots suivants. Dans la vue En écoute, **Moins comme ça** (passe le titre ; l'artiste sort des mix pour 30 jours) et **Plus comme ça** (5 titres proches juste après).
- **Mix du jour** : vos artistes regroupés par familles de goût, une tuile par famille sur l'accueil, refaits chaque jour.
- **Découvertes de la semaine** : 30 titres renouvelés chaque lundi, avec un badge *Nouveau* jusqu'à la première écoute.
- **Selon l'ambiance** : Chill, Concentration, Énergie, Fête, Nuit, à partir des radios d'ambiance de Deezer, triées selon vos goûts.
- Connecté : votre Flow et vos playlists rejoignent les candidats, et les artistes qui partagent vos playlists avec vos favoris remontent.
- Le « Mix inspiré par ce titre » de Deezer nourrit les mix depuis un titre et *Pour toi*.
- `npm run reco:eval` : évaluation hors ligne d'un journal exporté (recall@50, NDCG@50, face à un classement par popularité).

### Modifié
- `page-bridge.js` (extension) sait aussi lancer une liste de titres et en ajouter à la file, en plus de lire le titre en cours ; il ne copie que les informations publiques du titre.
- Le filtre *Masquer les titres explicites* s'applique aussi aux mix.

### Corrigé
- Vue En écoute : plusieurs artistes s'affichaient collés après la virgule (« GIMS,Mauvais djo »).
- Réglages › Thèmes : les descriptions des thèmes intégrés s'affichent dans la langue choisie, au lieu de rester en anglais.

### Modifié
- Captures et tuiles du Chrome Web Store refaites en anglais et en français, avec les polices actuelles ; cover GitHub en anglais.

## [1.2.0] — 2026-11-25

### Ajouté
- Better Deezer parle espagnol, allemand, italien, portugais et néerlandais, en plus du français et de l'anglais. La langue suit celle de Deezer, ou se choisit dans *Réglages › Apparence*.
- Choix de la police dans *Réglages › Apparence* : Space Grotesk + Inter (par défaut), Bricolage Grotesque + Instrument Sans, Manrope, Sora + DM Sans, Outfit + Figtree ou Plus Jakarta Sans. Le changement se fait en fondu, sans recharger.
- Fiche du Chrome Web Store en 8 langues : nom et résumé traduits dans l'extension (`_locales`), descriptions dans `store/listing/`.
- Lien vers la fiche du Chrome Web Store.

### Modifié
- Nouvelles polices par défaut : Space Grotesk pour les titres, Inter pour l'interface.

### Corrigé
- Vue En écoute : sans paroles (introuvables, instrumental, pas de connexion), la pochette et les boutons se centrent, avec la raison en dessous.
- Vue En écoute : le titre garde « ? », « ! », « : » et « ; » sur la même ligne que le mot précédent, et ses lignes sont équilibrées.

## [1.1.3] — 2026-11-07

### Modifié
- Nouvelle icône.

## [1.1.2] — 2026-11-07

### Ajouté
- Icônes de l'extension, prête pour le Chrome Web Store (textes et visuels de la fiche dans `store/`).
- Politique de confidentialité en anglais (`docs/privacy.md`).
- Fichiers de projet open source : guide de contribution, politique de sécurité, modèles d'issues et de pull requests, ce journal.

### Modifié
- Messages d'erreur et dépannage : plus de mention d'un dépôt privé.

## [1.1.1] — 2026-11-07

### Modifié
- Bouton lecture du lecteur réduit à 32 px.

### Corrigé
- Ligne d'installation de secours via GitHub CLI.

## [1.1.0] — 2026-11-07

### Ajouté
- Commande `better-deezer`, sur le modèle de `spicetify` : `status`, `update` (avec vérification SHA-256), `apply`, `restore`, `restart`, `logs`, `uninstall`, `version`.
- Entrée *Paramètres Windows › Applications* pour désinstaller.
- README et documentation en français.

### Modifié
- L'application Windows est modifiée directement (`app.asar`), comme Spicetify le fait pour Spotify : plus de lanceur ni de raccourci séparé. Le correctif est remis à l'ouverture de session après une mise à jour de Deezer.
- La barre latérale dépliée est centrée comme la barre repliée.

### Corrigé
- Dans l'application Windows, toutes les entrées de la barre latérale paraissaient actives (routage par le hash).
- Des barres de défilement réapparaissaient sous les carrousels de l'accueil.
- Les chevrons Précédent / Suivant de l'application se superposaient à la barre latérale.
- Popover des recherches récentes : « Tout effacer » et les cœurs restaient au milieu ; première lettre des titres rognée.
- Better Deezer ne démarre plus sur les pages vitrines de deezer.com, seulement sur le lecteur.

## [1.0.0] — 2026-11-07

Première version publique.

### Ajouté
- Thème Graphite (sombre et clair) et 5 autres thèmes intégrés, Marketplace de thèmes de la communauté, installation par lien ou fichier, éditeur avec aperçu en direct et contrôle de lisibilité.
- Modules activables à chaud : vue **En écoute** avec paroles synchronisées (mot à mot quand Deezer les a, sinon LRCLIB), transitions entre les pages, masquage des bannières promotionnelles, minuteur de sommeil avec fondu, accent selon la pochette, mode compact.
- Recherche centrée sur la fenêtre avec bouton Accueil, `Ctrl K`.
- Barre latérale et lecteur flottants ; barre latérale configurable (afficher, masquer, réordonner).
- Volume : curseur qui se déplie au clic, molette (5 %, 1 % avec Maj). Molette sur la pochette du lecteur pour avancer de 5 s.
- Accueil : sections à masquer, ordre Familier / Découverte / selon l'heure, liste *Ne plus me recommander*.
- En-têtes d'album et d'artiste teintés par la pochette, popularité en barre fine, filtre *Masquer les titres explicites*.
- Menus, notifications, modales et toasts restylés ; réglages Better Deezer (`Ctrl ,`) ; carte de bienvenue au premier lancement.
- Extension Chrome / Edge, userscript et installation Windows en une ligne.

[Non publié]: https://github.com/Gabizoc/Better-Deezer/compare/v1.4.0...HEAD
[1.4.0]: https://github.com/Gabizoc/Better-Deezer/compare/v1.3.2...v1.4.0
[1.3.2]: https://github.com/Gabizoc/Better-Deezer/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/Gabizoc/Better-Deezer/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/Gabizoc/Better-Deezer/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/Gabizoc/Better-Deezer/compare/v1.1.3...v1.2.0
[1.1.3]: https://github.com/Gabizoc/Better-Deezer/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/Gabizoc/Better-Deezer/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/Gabizoc/Better-Deezer/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/Gabizoc/Better-Deezer/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Gabizoc/Better-Deezer/releases/tag/v1.0.0
