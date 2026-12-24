// Positions approximatives, à affiner avec des pratiquants locaux.
// windFrom : null = vent face à la pente, calculé à partir du relief.
export const SITES = [
  { id: 'forclaz', name: 'Annecy · Col de la Forclaz', region: 'Haute-Savoie',
    takeoff: [45.8140, 6.2468], landing: [45.7815, 6.2215], windFrom: null },
  { id: 'sthilaire', name: 'Saint-Hilaire-du-Touvet', region: 'Isère',
    takeoff: [45.3070, 5.8880], landing: [45.3030, 5.9070], windFrom: null },
  { id: 'puydedome', name: 'Puy de Dôme', region: 'Auvergne',
    takeoff: [45.7723, 2.9620], landing: null, windFrom: null },
  { id: 'pilat', name: 'Dune du Pilat', region: 'Gironde · bord de mer',
    takeoff: [44.5882, -1.2126], landing: null, windFrom: 270 },
  { id: 'millau', name: 'Millau · Puncho d\'Agast', region: 'Aveyron',
    takeoff: [44.1097, 3.1008], landing: null, windFrom: null },
];
