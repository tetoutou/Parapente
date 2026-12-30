// Positions relevées sur la photo aérienne et le relief LiDAR, à confirmer avec des pratiquants locaux.
// windFrom : null = vent face à la pente, calculé à partir du relief.
export const SITES = [
  { id: 'forclaz', name: 'Annecy · Col de la Forclaz', region: 'Haute-Savoie',
    takeoff: [45.81412, 6.24685], landing: [45.7815, 6.2215], windFrom: null },
  { id: 'sthilaire', name: 'Saint-Hilaire-du-Touvet', region: 'Isère',
    takeoff: [45.3068, 5.88785], landing: [45.3025, 5.90628], windFrom: null },
  { id: 'puydedome', name: 'Puy de Dôme', region: 'Auvergne',
    takeoff: [45.7723, 2.9620], landing: null, windFrom: null },
  { id: 'pilat', name: 'Dune du Pilat', region: 'Gironde · bord de mer',
    takeoff: [44.5885, -1.2142], landing: null, windFrom: 270 },
  { id: 'millau', name: 'Millau · Puncho d\'Agast', region: 'Aveyron',
    takeoff: [44.11015, 3.10107], landing: null, windFrom: null },
];
