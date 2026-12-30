# Parapente

Simulateur de parapente pour Android, sur le relief et les photos aériennes de sites réels.

![Le prototype au col de la Forclaz](docs/prototype-forclaz.jpg)

*Capture du prototype dans un navigateur. Intentions visuelles :
[vol](docs/maquette-vol.jpg) et [choix du site](docs/maquette-sites.jpg) (maquettes).*

## Sur ordinateur (Windows)

[Télécharger Parapente.exe](https://github.com/tetoutou/Parapente/raw/main/pc/Parapente.exe), puis double-cliquer : rien à installer.
Le jeu s'ouvre dans sa propre fenêtre (Edge ou Chrome) et s'arrête avec elle. Les cartes sont gardées
dans `%LocalAppData%\Parapente` (2 Go au plus).

Clavier : Espace gonfler et courir, ← → ↓ freins (Maj : à fond), Q D sellette, ↑ accélérateur, E oreilles,
V vue, B montrer l'air, P pause, F plein écran, R maintenu secours. Manette : gâchettes pour les freins, stick gauche pour la
sellette, A courir, B accélérateur, X oreilles, Y vue, RB montrer l'air, Start pause, Select maintenu secours.

Pour reconstruire (Go nécessaire, donne aussi la version Linux) : `./desktop/build.sh`

## Simulateur

Une vraie sellette et de vraies commandes de frein peuvent piloter le jeu sur ordinateur, avec un petit
boîtier USB à fabriquer : [matériel, câblage, montage et réglage](simulateur/README.md).

## État : prototype (0.13)

- Décollage de n'importe où dans le monde, choisi sur une carte ou par une recherche
- Décollage à pied (gonflage, temporisation, course) ou treuillé
- Sellette, en penchant le téléphone ou au curseur
- Vent réel en direct : vitesse, direction et rafales de la balise la plus représentative, ou prévision météo à défaut
- Relief LiDAR HD de l'IGN en France : un point tous les 2 m environ près du pilote
- Écoulement de l'air autour du relief : ascendance de pente, accélération sur les crêtes, rotors sous le vent
- 5 sites prêts : Col de la Forclaz, Saint-Hilaire-du-Touvet, Puy de Dôme, Dune du Pilat, Millau
- Freins gauche et droit, accélérateur, oreilles, arrondi, parachute de secours
- Décrochage, vrille, spirale engagée, abattée, fermetures latérales et frontales
- Commandes de frein progressives, comme un vrai bras
- Accrochage dans les arbres : voile sur la cime, pilote suspendu ; un bout d'aile qui touche se ferme
- Tangage et roulis pendulaires (wing-overs), horizon qui bascule en vue pilote
- Distance parcourue et distance au décollage
- Vent, thermiques (signalés par des cumulus), ascendance de pente, turbulences sous le vent
- Atterrissage noté, variomètre sonore, trois vues
- Vue « Air » pour débuter : filets de vent, zones qui montent, qui descendent, et rotors
- Forêts d'épicéas, pins, feuillus, peupliers et buissons, placées d'après la photo aérienne et l'altitude
- Bâtiments en 3D avec leurs vraies formes et hauteurs, collisions comprises
- Relief éclairé par le soleil, brume, eau animée avec reflets, herbe en volume, ombres de la voile et des nuages
- Paysage « Rapide » ou « Détaillé » au choix ; la netteté s'adapte si l'appareil peine
- Cartes téléchargées en vol puis gardées sur le téléphone

Ce qui manque encore : l'effet des bâtiments sur le vent, le téléchargement d'un site à l'avance.

**Ce jeu n'est pas un outil de formation au parapente.** Le modèle de vol est simplifié.
Les positions des décollages et atterrissages sont approximatives.

## Installer

**[Télécharger parapente-0.13.apk](https://github.com/tetoutou/Parapente/raw/main/apk/parapente-0.13.apk)**

Autre possibilité, pour la toute dernière version :
Onglet **Actions** du dépôt → dernier lancement « APK » → `parapente-apk`, à décompresser,
puis ouvrir `app-debug.apk` sur le téléphone (autoriser l'installation d'applications inconnues).
Android 8 minimum. Il s'agit d'une version de test : désinstaller l'ancienne avant d'en installer
une nouvelle si Android refuse la mise à jour.

## Jouer

La hauteur du doigt, à gauche ou à droite de l'écran, donne la hauteur de la main :
en haut bras levé, en bas frein à fond.

| Geste | Effet |
|---|---|
| Maintenir GONFLER puis COURIR | Décollage, face au vent et à la pente. Par vent fort, un peu de frein quand la voile arrive au-dessus |
| Sellette | Virage qui perd peu d'altitude |
| Un frein à moitié | Virage plus serré, qui perd davantage |
| Un frein appuyé plusieurs secondes | Spirale engagée |
| Un seul frein à fond | Vrille : relever cette main |
| Les deux à fond plus d'une seconde environ | Décrochage : remonter les mains |
| Sortie de décrochage | Un coup de frein pour temporiser, sinon fermeture frontale |
| Les deux d'un coup à environ 2 m du sol | Arrondi pour poser |

## Développer

```bash
node --test test/*.test.mjs        # modèle de vol
python3 tools/serve.py             # jeu dans le navigateur, flèches du clavier
gradle :app:assembleDebug          # APK (SDK Android 35, Java 17 ou plus)
```

Le jeu (`app/src/main/assets/www`) est écrit en JavaScript avec three.js, affiché par une
activité Android native (`MainActivity.java`) qui sert les fichiers et met les cartes en cache.
La première proposition envisageait Unity ; ce choix permet un prototype léger et testable.

## Données et licences

| Donnée | Source | Conditions |
|---|---|---|
| Photos, France et outre-mer (partiel) | [IGN, Géoplateforme](https://geoservices.ign.fr/) | Licence Ouverte Etalab 2.0, mention « © IGN » |
| Photos, Suisse | [swisstopo SWISSIMAGE](https://www.swisstopo.admin.ch/) | Données ouvertes, mention « © swisstopo » |
| Photos, Autriche | [basemap.at](https://basemap.at/) | CC BY 4.0 |
| Photos, Espagne | [PNOA, IGN España](https://pnoa.ign.es/) | CC BY 4.0 |
| Photos, États-Unis | [USGS National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map) | Domaine public |
| Photos, reste du monde (10 m) | [Sentinel-2 cloudless 2016](https://s2maps.eu/) par EOX | CC BY 4.0, données Copernicus Sentinel modifiées 2016 |
| Fond de carte hors de France | [EOX::Maps](https://maps.eox.at/) | Données © OpenStreetMap ; conditions d'usage du service à vérifier avant toute diffusion commerciale |
| Vent réel, balises | [OpenWindMap](https://openwindmap.org) | Community License : mention et lien visibles ; toute autre source de vent ajoutée doit être ouverte |
| Vent réel, prévision | [MET Norway](https://api.met.no/) | CC BY 4.0 |
| Bâtiments | [OpenFreeMap](https://openfreemap.org/) | © OpenMapTiles, © OpenStreetMap (ODbL) |
| Recherche de lieux | [Nominatim](https://nominatim.org/) | © OpenStreetMap, ODbL, une requête à la fois |
| Relief (France) | [LiDAR HD et RGE ALTI](https://geoservices.ign.fr/lidarhd) (IGN) | Licence Ouverte Etalab 2.0, © IGN |
| Relief (ailleurs, et au loin) | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen) | [Attributions des sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| Moteur 3D | [three.js](https://threejs.org/) | MIT |
