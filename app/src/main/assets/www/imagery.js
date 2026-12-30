// Choix des photos aériennes selon le pays, avec le satellite mondial en secours.
// Zones [sud, ouest, nord, est]. max : dernier niveau de zoom servi par la source.
export const FRANCE = [[41.3, -5.3, 51.2, 9.7], [-21.5, 55.1, -20.8, 55.9], [15.8, -61.9, 16.6, -60.9],
  [14.3, -61.3, 15, -60.7], [2, -54.7, 5.9, -51.5], [-13.1, 44.9, -12.6, 45.4]];
const SOURCES = [
  { id: 'fr', max: 19, boxes: FRANCE, credit: '© IGN' },
  { id: 'ch', max: 19, boxes: [[45.8, 5.9, 47.85, 10.55]], credit: '© swisstopo' },
  { id: 'at', max: 19, boxes: [[46.3, 9.5, 49.1, 17.2]], credit: 'basemap.at' },
  { id: 'es', max: 19, boxes: [[35.8, -9.4, 43.9, 4.4], [27.5, -18.3, 29.5, -13.3]], credit: 'PNOA © IGN España' },
  { id: 'us', max: 16, boxes: [[24.4, -125, 49.4, -66.9], [18.8, -160.5, 22.4, -154.7]], credit: 'USGS' },
];
const WORLD = { id: 's2', max: 14, credit: 'Sentinel-2 cloudless 2016 © EOX' };
const PLAN = { id: 'plan', max: 18, boxes: FRANCE };
const MAP = { id: 'map', max: 15 };

export const loadImage = url => new Promise(resolve => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = url;
});

export const tileLat = (z, y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;
const covers = (source, lat, lon) => !source.boxes
  || source.boxes.some(([s, w, n, e]) => lat > s && lat < n && lon > w && lon < e);

function canvas256() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  return [c, c.getContext('2d', { willReadFrequently: true })];
}

/** Tuile d'une source ; au-delà de son zoom maximal, on agrandit la tuile parente. */
async function fetchTile(source, z, x, y) {
  const up = Math.max(0, z - source.max), k = 2 ** up;
  const img = await loadImage(`img/${source.id}/${z - up}/${Math.floor(x / k)}/${Math.floor(y / k)}`);
  if (!img || (!up && source !== WORLD)) return img;
  const [c, g] = canvas256();
  if (source === WORLD) g.filter = 'brightness(1.6) sepia(.12) saturate(1.15)';
  const s = 256 / k;
  g.drawImage(img, (x % k) * s, (y % k) * s, s, s, 0, 0, 256, 256);
  return c;
}

/** Première source qui couvre la tuile. Les bords de couverture, blancs, sont complétés. */
async function compose(chain, z, x, y, merge) {
  const lat = tileLat(z, y + 0.5), lon = (x + 0.5) / 2 ** z * 360 - 180;
  let partial = null;
  for (const source of chain) {
    if (!covers(source, lat, lon)) continue;
    const img = await fetchTile(source, z, x, y);
    if (!img) continue;
    if (partial) {
      const [c, g] = canvas256();
      g.drawImage(img, 0, 0, 256, 256);
      const under = g.getImageData(0, 0, 256, 256), a = partial.data, b = under.data;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.min(a[i], a[i + 1], a[i + 2]) < 250) { b[i] = a[i]; b[i + 1] = a[i + 1]; b[i + 2] = a[i + 2]; }
      }
      g.putImageData(under, 0, 0);
      return c;
    }
    if (!source.boxes) return img;
    const [, g] = canvas256();
    g.drawImage(img, 0, 0, 256, 256);
    const data = g.getImageData(0, 0, 256, 256);
    let white = 0;
    for (let i = 0; i < data.data.length; i += 16) {
      if (data.data[i] > 253 && data.data[i + 1] > 253 && data.data[i + 2] > 253) white++;
    }
    white /= 16384;
    if (white > 0.95) continue;
    if (merge && white > 0.08) { partial = data; continue; }
    return img;
  }
  return null;
}

/** Photos pour un site : la source qui couvre le décollage passe en premier. */
export async function photosFor(lat, lon) {
  const z = 15, n = 2 ** z;
  const x = Math.floor((lon + 180) / 360 * n);
  const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  let first = null;
  for (const s of SOURCES) {
    if (covers(s, lat, lon) && await compose([s], z, x, y, false)) { first = s; break; }
  }
  const chain = [...(first ? [first] : []), ...SOURCES.filter(s => s !== first), WORLD];
  const sharp = chain.filter(s => s.boxes);
  return {
    credit: (first ?? WORLD).credit,
    max: (first ?? WORLD).max,
    /** fine : seulement les vraies photos, jamais le satellite agrandi. */
    tile: (tz, tx, ty, fine) => compose(fine ? sharp : chain, tz, tx, ty, true),
  };
}

/** Tuiles de la carte de choix du site. */
export const mapTile = (layer, z, x, y) => layer === 'photo'
  ? compose([...SOURCES, WORLD], z, x, y, true)
  : compose(z < 5 ? [MAP] : [PLAN, MAP], z, x, y, false);
