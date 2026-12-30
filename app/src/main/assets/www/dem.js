// Relief : LiDAR HD de l'IGN en France, complété par le relief IGN classique, puis par le relief mondial.
import { FRANCE, loadImage, tileLat } from './imagery.js';

const HOLE = -60;            // sous cette altitude, l'IGN n'a pas de mesure (aucun sol français n'est si bas)
export const GLOBAL_MAX = 15;                 // zoom maximal du relief mondial
const LIDAR_MIN = 13;                         // plus loin, la différence ne se voit pas

/** L'IGN couvre-t-il cette tuile ? */
export function inFrance(z, x, y) {
  const lat = tileLat(z, y + 0.5), lon = (x + 0.5) / 2 ** z * 360 - 180;
  return FRANCE.some(([s, w, n, e]) => lat > s && lat < n && lon > w && lon < e);
}

/** Altitude au point (u, v) d'une tuile carrée, entre 0 et 1. */
export function sample(d, u, v) {
  const S = Math.sqrt(d.length);
  const fx = Math.min(S - 1.001, Math.max(0, u * S - 0.5)), fy = Math.min(S - 1.001, Math.max(0, v * S - 0.5));
  const i = fx | 0, j = fy | 0, a = fx - i, b = fy - j, k = j * S + i;
  return (d[k] * (1 - a) + d[k + 1] * a) * (1 - b) + (d[k + S] * (1 - a) + d[k + S + 1] * a) * b;
}

/** Repère les trous, élargis de 2 points : au bord, les valeurs du serveur sont faussées. */
export function holes(h) {
  const S = Math.sqrt(h.length), bad = new Uint8Array(h.length);
  let count = 0;
  for (let k = 0; k < h.length; k++) {
    if (h[k] > HOLE && h[k] < 9000) continue;
    const x = k % S, y = (k - x) / S;
    for (let j = Math.max(0, y - 2); j <= Math.min(S - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(S - 1, x + 2); i++) {
      if (!bad[j * S + i]) { bad[j * S + i] = 1; count++; }
    }
  }
  return { bad, count };
}

async function grid(source, z, x, y) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(`${source}/${z}/${x}/${y}`);
      if (response.ok) {
        const data = await response.arrayBuffer();
        if (data.byteLength === 65536 || data.byteLength === 262144) return new Float32Array(data);
      }
    } catch { /* réseau : on réessaie une fois */ }
    await new Promise(r => { setTimeout(r, 600); });
  }
  return null;
}

async function global(z, x, y) {
  const img = await loadImage(`dem/${z}/${x}/${y}`);
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 256, 256);
  const p = g.getImageData(0, 0, 256, 256).data, h = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) h[i] = p[i * 4] * 256 + p[i * 4 + 1] + p[i * 4 + 2] / 256 - 32768;
  return h;
}

/**
 * Charge une tuile de relief : { h, lidar } ; lidar est la part mesurée par LiDAR.
 * null : échec, à réessayer. false : rien de plus fin que le relief mondial ici.
 */
export async function loadDem(z, x, y) {
  if (z < LIDAR_MIN || !inFrance(z, x, y)) {
    if (z > GLOBAL_MAX) return false;
    const h = await global(z, x, y);
    return h && { h, lidar: 0 };
  }
  const h = await grid('lidar', z, x, y);
  let missing = h ? holes(h) : null;
  const lidar = h ? 1 - missing.count / h.length : 0;
  if (h && !missing.count) return { h, lidar };
  const fill = other => {
    if (!h) return other;
    for (let k = 0; k < h.length; k++) if (missing.bad[k]) h[k] = other[k];
    return h;
  };
  const classic = await grid('rge', z, x, y);
  if (classic) {
    missing = missing ? holes(fill(classic)) : holes(classic);
    if (!missing.count) return { h: h ?? classic, lidar };
  }
  const mine = h ?? classic;
  if (z > GLOBAL_MAX && (!mine || missing.count === mine.length)) return false;
  // Étranger ou pleine mer : relief mondial, sans le fond de l'eau.
  const up = Math.max(0, z - GLOBAL_MAX), m = 2 ** up;
  const far = await global(z - up, Math.floor(x / m), Math.floor(y / m));
  if (!far) return null;
  if (!mine) return { h: far.map(v => Math.max(0, v)), lidar: 0 };
  const S = Math.sqrt(mine.length);
  for (let k = 0; k < mine.length; k++) if (missing.bad[k]) {
    const u = ((x % m) + (k % S + 0.5) / S) / m, v = ((y % m) + (Math.floor(k / S) + 0.5) / S) / m;
    mine[k] = Math.max(0, sample(far, u, v));
  }
  return { h: mine, lidar };
}
