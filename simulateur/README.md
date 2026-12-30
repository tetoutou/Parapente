# Le simulateur : une vraie sellette, de vraies commandes

Un petit boîtier USB lit la sellette et les freins. L'ordinateur le voit comme une manette ;
le jeu apprend ensuite tes gestes en une minute.

> **Sécurité.** Ces plans concernent l'électronique et les commandes, **pas la suspension**.
> - Accroche la sellette à un portique ou à un point d'ancrage dont le fabricant ou un professionnel
>   garantit la charge pour une personne en mouvement. Pas de barre de traction de porte, pas de plafond en plâtre.
> - Assis, tes pieds doivent toujours pouvoir toucher le sol. Rien de dur ni de pointu autour.
> - **Retire le parachute de secours** de la sellette et mets une fausse poignée.
> - **Un levier lâché revient très vite, à hauteur de visage.** Entoure sa course et le sandow d'un capot fixe avant
>   d'installer quelqu'un. Écrous autofreinés, et un câble de sécurité entre chaque module et le portique.
> - Garde au moins 10 cm entre les commandes et les sangles de la sellette, même penché à fond.
> - Utilise une vieille sellette. Si c'est celle avec laquelle tu voles, ne la perce pas, ne la modifie pas,
>   et fais-la contrôler avant de revoler.
> - Au début, ne t'installe pas seul. Fais des pauses : des sangles qui serrent les cuisses longtemps sont dangereuses.

## Matériel

Prix indicatifs, hors sellette, portique, écran, bois et visserie : environ 40 à 70 €. Compte plutôt 150 € en tout.

| Quantité | Pièce | Rôle |
|---|---|---|
| 1 | Arduino **Leonardo** (le plus simple) ou Pro Micro 5 V, à puce ATmega32U4 | Boîtier USB. Un Arduino Uno ou Nano ne marche pas |
| 1 | Module **GY-521** (MPU-6050) | Inclinaison de la sellette |
| 2 | Potentiomètre 10 kΩ **linéaire** (marqué B10K), un tour | Position des freins |
| 1 | Bouton poussoir | Gonfler, courir, relancer un vol |
| 2 | Bouton poussoir et contact à tirette (facultatifs) | Vue, fausse poignée de secours |
| 4 | Roulements 608 (roller, skate), 2 tiges filetées M8 | Axes des leviers |
| 2 | Tasseaux de 40 cm, 2 poulies, cordelette, sandow, butées | Leviers de frein |
| 1 | Câble USB **de données** assez long, petit boîtier en plastique, fil | |

## 1. Le boîtier

![Câblage](cablage.svg)

1. Installe [Arduino IDE](https://www.arduino.cc/en/software) et ouvre `boitier/boitier.ino`.
2. Menu Outils : carte **Arduino Leonardo** (aussi pour un Pro Micro 5 V) et le port qui apparaît.
3. Clique sur Téléverser. Aucune bibliothèque à ajouter.
4. Sous Windows, cherche « Configurer les contrôleurs de jeu USB » : l'Arduino y est. Ses axes bougent avec les
   capteurs. Fais cet essai sur une table, **avant** de monter quoi que ce soit.

## 2. Le montage

![Montage](montage.svg)

- **Sellette :** deux points d'accroche séparés, à l'écart de ta ventrale. Avec un seul point, tu tournerais sur toi-même.
- **Capteur :** bien à plat et solidement fixé sous le plateau, au milieu, composants vers le haut, flèche **X** vers l'avant.
  Garde les fils entre le GY-521 et l'Arduino sous 30 cm ; seul le câble USB est long.
- **Freins :** la cordelette part du bout du levier, passe par une poulie au-dessus de toi et arrive à la poignée,
  à hauteur de tes élévateurs. Le sandow remonte le levier et donne l'effort : plus il est tendu, plus c'est dur.
- **Butées :** deux chevilles sur une joue en contreplaqué. Le levier doit taper dedans, jamais dans la fin de course du potentiomètre, qui casserait.
  Le potentiomètre suit l'axe mais ne porte aucun effort.
- **Bouton gonfler :** sur une poignée ou un élévateur, sous le pouce.

## 3. Le réglage dans le jeu

1. Lance [Parapente.exe](https://github.com/tetoutou/Parapente/raw/main/pc/Parapente.exe), menu
   **Simulateur : sellette et commandes…**
2. Appuie sur un bouton du boîtier : le jeu ne peut pas le voir avant.
3. Commence le réglage et suis les consignes. Chaque position est retenue quand tu la tiens une seconde,
   sans souris ni clavier. Le sens de montage des capteurs n'a pas d'importance.

Le réglage est gardé. Avec le boîtier branché, le vol s'affiche par les yeux du pilote.
Le bouton gonfler lance aussi un vol depuis le menu et après l'atterrissage. En vol, la touche **C** du clavier
recentre la sellette si tu es mal assis au départ.

## Si ça ne marche pas

| Problème | Piste |
|---|---|
| L'ordinateur ne voit rien | Câble USB de charge seule : essaie un câble de données |
| Le jeu ne voit pas le boîtier | Appuie sur un bouton du boîtier, fenêtre du jeu au premier plan |
| La sellette ne réagit pas | Fils SDA et SCL inversés ; le GY-521 doit avoir sa petite lampe allumée |
| Le virage part en tanguant, pas en se penchant | Capteur tourné d'un quart de tour : flèche X vers l'avant |
| Un frein tremble | Mauvais contact, ou potentiomètre usé |
| L'étape « penche-toi » ne passe pas | Il faut au moins 3° : desserre un peu la ventrale |

## Aller plus loin

Accélérateur au pied : un troisième potentiomètre sur A2, et `AVEC_ACCELERATEUR = true` dans le programme.
