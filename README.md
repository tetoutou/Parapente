# Parapente

Simulateur de parapente pour Android, sur le relief et les photos aériennes de sites réels.

![Le prototype au col de la Forclaz](docs/prototype-forclaz.jpg)

*Capture du prototype dans un navigateur. Intentions visuelles :
[vol](docs/maquette-vol.jpg) et [choix du site](docs/maquette-sites.jpg) (maquettes).*

## État : premier prototype (0.1)

- 5 sites : Col de la Forclaz, Saint-Hilaire-du-Touvet, Puy de Dôme, Dune du Pilat, Millau
- Freins gauche et droit, accélérateur, arrondi, décrochage, fermetures, parachute de secours
- Vent, thermiques (signalés par des cumulus), ascendance de pente, turbulences sous le vent
- Atterrissage noté, variomètre sonore, trois vues
- Cartes téléchargées en vol puis gardées sur le téléphone

Ce qui manque encore : le décollage en courant (le vol démarre en l'air), les bâtiments en 3D,
l'eau animée, des arbres réalistes, le téléchargement d'un site à l'avance.

**Ce jeu n'est pas un outil de formation au parapente.** Le modèle de vol est simplifié.
Les positions des décollages et atterrissages sont approximatives.

## Installer

**[Télécharger parapente-0.1.apk](https://github.com/tetoutou/Parapente/raw/main/apk/parapente-0.1.apk)**

Autre possibilité, pour la toute dernière version :
Onglet **Actions** du dépôt → dernier lancement « APK » → `parapente-apk`, à décompresser,
puis ouvrir `app-debug.apk` sur le téléphone (autoriser l'installation d'applications inconnues).
Android 8 minimum. Il s'agit d'une version de test : désinstaller l'ancienne avant d'en installer
une nouvelle si Android refuse la mise à jour.

## Jouer

Glisser le doigt vers le bas sur la gauche ou la droite de l'écran pour freiner de ce côté.
Les deux ensemble pour ralentir, et d'un coup à environ 2 m du sol pour l'arrondi.
Ne pas les garder à fond plus de 2 secondes : la voile décroche.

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
| Photos aériennes | [IGN, Géoplateforme](https://geoservices.ign.fr/) | Licence Ouverte Etalab 2.0, mention « © IGN » |
| Relief | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen) | [Attributions des sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| Moteur 3D | [three.js](https://threejs.org/) | MIT |
