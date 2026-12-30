// Relief et photos aériennes chargés par tuiles autour du pilote.
import * as THREE from './three.module.js';
import { loadDem, sample } from './dem.js';
import { KIND, inCrown } from './trees.js';
import { terrainMaterial } from './atmosphere.js';

const R = 6378137;
const WORLD = 2 * Math.PI * R;
const ROOT_ZOOM = 11;
const DEM_ZOOM = 14;          // relief courant : un point tous les 7 m environ
const FINE_ZOOM = 16;         // près du pilote, là où le LiDAR existe : moins de 2 m
const GRID = 32;

function pixels(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 256, 256);
  return ctx.getImageData(0, 0, 256, 256).data;
}

export class Terrain {
  /** photos : fournisseur de tuiles (voir imagery.js), inutile pour lire seulement le relief. */
  constructor(scene, lat, lon, photos = null, maxZoom = 18, forest = null) {
    this.forest = forest;
    this.source = photos;
    this.maxZoom = Math.min(maxZoom, Math.max(17, photos?.max ?? 17));
    this.version = 0;           // change quand une photo plus fine arrive près du sol
    this.clearings = [];        // zones sans arbres : { x, z, r }
    this.group = new THREE.Group();
    scene.add(this.group);
    this.k = Math.cos(lat * Math.PI / 180);
    [this.ox, this.oy] = this.mercator(lat, lon);
    this.dems = new Map();      // clé -> Float32Array (ou false : rien de plus fin ici)
    this.pending = new Map();
    this.recent = [FINE_ZOOM, DEM_ZOOM].map(zoom => ({ zoom, n: 2 ** zoom, x: NaN, y: NaN, d: null, count: -1 }));
    this.lidar = false;
    this.queue = [];
    this.loading = 0;
    this.disposed = false;
    this.photos = 0;
    this.failures = 0;

    const n = 2 ** ROOT_ZOOM;
    const cx = Math.floor((this.ox + WORLD / 2) / WORLD * n);
    const cy = Math.floor((WORLD / 2 - this.oy) / WORLD * n);
    this.roots = [];
    for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) this.roots.push(this.node(ROOT_ZOOM, cx + x, cy + y));
  }

  mercator(lat, lon) {
    return [R * lon * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
  }
  /** Coordonnées locales (mètres) d'un point géographique. */
  local(lat, lon) {
    const [x, y] = this.mercator(lat, lon);
    return { x: (x - this.ox) * this.k, z: -(y - this.oy) * this.k };
  }
  corner(z, x, y) {
    const n = 2 ** z;
    return [(x * WORLD / n - WORLD / 2 - this.ox) * this.k, -((WORLD / 2 - y * WORLD / n) - this.oy) * this.k];
  }
  tileOf(z, x, zz) {
    const n = 2 ** z;
    const mx = x / this.k + this.ox, my = -zz / this.k + this.oy;
    const tx = (mx + WORLD / 2) / WORLD * n, ty = (WORLD / 2 - my) / WORLD * n;
    return { x: Math.floor(tx), y: Math.floor(ty), u: tx - Math.floor(tx), v: ty - Math.floor(ty) };
  }

  node(z, x, y, parent = null) {
    const [x0, z0] = this.corner(z, x, y), [x1, z1] = this.corner(z, x + 1, y + 1);
    return { z, x, y, parent, px: null, x0, z0, x1, z1, mesh: null, state: 'empty', children: null };
  }

  dem(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (this.dems.has(key)) return Promise.resolve(this.dems.get(key));
    if (!this.pending.has(key)) {
      this.pending.set(key, loadDem(z, x, y).then(d => {
        this.pending.delete(key);
        if (d === null) return null;     // on réessaiera
        this.dems.set(key, d && d.h);
        if (d && z >= DEM_ZOOM) this.lidar = d.lidar > 0.5;
        return d && d.h;
      }));
    }
    return this.pending.get(key);
  }

  /** Charge le relief précis autour d'un point. */
  async prime(x, z, radius = 500) {
    const jobs = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const t = this.tileOf(DEM_ZOOM, x + dx * radius, z + dz * radius);
      jobs.push(this.dem(DEM_ZOOM, t.x, t.y));
    }
    const t = this.tileOf(FINE_ZOOM, x, z);
    jobs.push(this.dem(FINE_ZOOM, t.x, t.y));
    await Promise.all(jobs);
  }

  /** Altitude du sol ; utilise la tuile la plus précise déjà chargée. */
  heightAt(x, z) {
    const a = ((x / this.k + this.ox) + WORLD / 2) / WORLD, b = (WORLD / 2 - (this.oy - z / this.k)) / WORLD;
    for (const r of this.recent) {       // même tuile qu'à l'appel précédent, le plus souvent
      const tx = a * r.n, ty = b * r.n, fx = Math.floor(tx), fy = Math.floor(ty);
      if (fx !== r.x || fy !== r.y || this.dems.size !== r.count) {
        r.x = fx; r.y = fy; r.count = this.dems.size;
        r.d = this.dems.get(`${r.zoom}/${fx}/${fy}`);
      }
      if (r.d) return sample(r.d, tx - fx, ty - fy);
    }
    for (let zoom = DEM_ZOOM - 1; zoom >= ROOT_ZOOM; zoom--) {
      const t = this.tileOf(zoom, x, z), d = this.dems.get(`${zoom}/${t.x}/${t.y}`);
      if (d) return sample(d, t.u, t.v);
    }
    return 0;
  }

  /** Pente autour d'un point : inclinaison (tangente) et direction de la descente en degrés. */
  slopeAt(x, z, d = 40) {
    const gx = (this.heightAt(x + d, z) - this.heightAt(x - d, z)) / (2 * d);
    const gz = (this.heightAt(x, z + d) - this.heightAt(x, z - d)) / (2 * d);
    return { slope: Math.hypot(gx, gz), downhill: (Math.atan2(-gx, gz) * 180 / Math.PI + 360) % 360 };
  }

  async build(n) {
    n.state = 'loading';
    const load = zoom => { const k = 2 ** (n.z - zoom); return this.dem(zoom, Math.floor(n.x / k), Math.floor(n.y / k)); };
    let dz = n.z > FINE_ZOOM ? FINE_ZOOM : Math.min(n.z, DEM_ZOOM);
    const ground = async () => {
      const h = await load(dz);
      if (h !== false) return h;
      dz = DEM_ZOOM;
      return load(dz);
    };
    let [d, img] = await Promise.all([ground(), this.source.tile(n.z, n.x, n.y, n.z > 17)]);
    const m = 2 ** (n.z - dz);
    if (this.disposed || n.state !== 'loading') return;
    if (!d) { n.state = 'failed'; n.retryAt = performance.now() + 5000; this.failures++; return; }

    if (!img && n.z > 17) img = this.cropParent(n);

    const H = (u, v) => sample(d, ((n.x % m) + u) / m, ((n.y % m) + v) / m);
    const side = GRID + 3, size = n.x1 - n.x0;
    const geo = new THREE.PlaneGeometry(1, 1, side - 1, side - 1);
    const pos = geo.attributes.position, uv = geo.attributes.uv, nor = geo.attributes.normal;
    const normal = new THREE.Vector3();
    for (let j = 0; j < side; j++) for (let k = 0; k < side; k++) {
      const u = Math.min(1, Math.max(0, (k - 1) / GRID)), v = Math.min(1, Math.max(0, (j - 1) / GRID));
      const skirt = k === 0 || j === 0 || k === side - 1 || j === side - 1;   // cache les raccords
      pos.setXYZ(j * side + k, n.x0 + size * u, H(u, v) - (skirt ? size * 0.04 : 0), n.z0 + (n.z1 - n.z0) * v);
      uv.setXY(j * side + k, u, 1 - v);
      // Pente du sol, mesurée sur une dizaine de mètres : elle reçoit le soleil.
      const e = Math.max(1 / GRID, 10 / size);
      normal.set(H(u - e, v) - H(u + e, v), 2 * e * size, H(u, v - e) - H(u, v + e)).normalize();
      nor.setXYZ(j * side + k, normal.x, normal.y, normal.z);
    }
    geo.computeBoundingSphere();
    let tex = null;
    if (img) {
      tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      this.photos++;
    }
    n.mesh = new THREE.Mesh(geo, terrainMaterial(tex));
    n.mesh.visible = false;
    this.group.add(n.mesh);
    if (img && this.forest && n.z >= 15) {
      const px = pixels(img);
      this.plant(n, px, H);
      if (n.z >= 17) { n.px = px; this.version++; }
    }
    n.state = 'ready';
  }

  /** Morceau de la photo parente, quand la source n'a pas de cliché plus fin. */
  cropParent(n) {
    const from = n.parent?.mesh?.material.map?.image;
    if (!from) return null;
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const half = from.width / 2;
    c.getContext('2d').drawImage(from, (n.x & 1) * half, (n.y & 1) * half, half, half, 0, 0, 256, 256);
    return c;
  }

  /** Couleur [r, v, b] de la photo la plus fine chargée à cet endroit, ou null. */
  colorAt(x, z) {
    let n = this.roots.find(r => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1), best = null;
    while (n) {
      if (n.px) best = n;
      n = n.children?.find(c => x >= c.x0 && x < c.x1 && z >= c.z0 && z < c.z1);
    }
    if (!best) return null;
    const q = (Math.floor((z - best.z0) / (best.z1 - best.z0) * 256) * 256 + Math.floor((x - best.x0) / (best.x1 - best.x0) * 256)) * 4;
    return [best.px[q], best.px[q + 1], best.px[q + 2]];
  }

  /** Largeur d'une tuile, en mètres. */
  width(zoom) { return WORLD / 2 ** zoom * this.k; }

  /** Appelle visit avec les arbres affichés des tuiles à moins de d mètres. */
  eachForest(x, z, d, visit) {
    const go = n => {
      if (x < n.x0 - d || x > n.x1 + d || z < n.z0 - d || z > n.z1 + d) return;
      if (n.mesh?.visible) n.mesh.children.forEach(t => visit(t.geometry)); else n.children?.forEach(go);
    };
    this.roots.forEach(go);
  }

  /** Arbre dont le houppier contient ce point : { x, y, z, h }, ou null. */
  treeAt(x, y, z) {
    let hit = null;
    this.eachForest(x, z, 10, g => {
      const t = g.attributes.aTree.array, info = g.attributes.aTint.array;
      for (let i = 0; i < t.length && !hit; i += 4) {
        if (Math.abs(t[i] - x) > 9 || Math.abs(t[i + 2] - z) > 9 || y > t[i + 1] + t[i + 3]) continue;
        const code = info[i + 3], tree = [t[i], t[i + 1], t[i + 2], t[i + 3]];
        if (inCrown(x, y, z, tree, Math.floor(code) % 16, 0.88 + 0.28 * (code % 1))) hit = { x: tree[0], y: tree[1], z: tree[2], h: tree[3] };
      }
    });
    return hit;
  }

  /**
   * Pose des arbres là où la photo est vert sombre. Leur place ne dépend pas de la finesse de la tuile.
   * Au loin (zoom 15), seul un arbre sur deux est gardé, un peu plus gros.
   */
  plant(n, px, H) {
    const list = [], STEP = 8, size = n.x1 - n.x0, far = n.z === 15;
    const hash = (i, j, k) => { const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
    // Bruit doux : les espèces poussent par peuplements.
    const stand = (x, z) => {
      const i = Math.floor(x / 70), j = Math.floor(z / 70), a = x / 70 - i, b = z / 70 - j;
      return (hash(i, j, 9) * (1 - a) + hash(i + 1, j, 9) * a) * (1 - b) + (hash(i, j + 1, 9) * (1 - a) + hash(i + 1, j + 1, 9) * a) * b;
    };
    const wooded = q => { const r = px[q], g = px[q + 1], b = px[q + 2]; return g < 105 && g > r + 3 && g > b * 0.92 && b < r + 10 && r < 90; };
    // Forêt d'un versant à l'ombre : bleu très sombre sur la photo, sans être de l'eau.
    const shady = q => { const r = px[q], g = px[q + 1], b = px[q + 2]; return Math.max(r, g, b) < 88 && Math.abs(g - r) < 16 && b >= r - 4 && b < r + 34; };
    const meter = 256 / size;
    const inShade = (u, v, a, b) => [[14, 0], [-14, 0], [0, 14], [0, -14]].every(([du, dv]) => {
      const s = (Math.min(255, Math.max(0, Math.round(v + dv * meter))) * 256 + Math.min(255, Math.max(0, Math.round(u + du * meter)))) * 4;
      return shady(s) || wooded(s);
    }) && Math.hypot(H(a + 20 / size, b) - H(a - 20 / size, b), H(a, b + 20 / size) - H(a, b - 20 / size)) > 40 * 0.12;
    for (let i = Math.floor(n.x0 / STEP); i * STEP < n.x1; i++) for (let j = Math.floor(n.z0 / STEP); j * STEP < n.z1; j++) {
      const extra = hash(i, j, 6) > 0.5;
      if (far && extra) continue;
      const wx = (i + hash(i, j, 1)) * STEP, wz = (j + hash(i, j, 2)) * STEP;
      if (wx < n.x0 || wx >= n.x1 || wz < n.z0 || wz >= n.z1) continue;
      if (this.clearings.some(c => Math.hypot(wx - c.x, wz - c.z) < c.r)) continue;
      const a = (wx - n.x0) / size, b = (wz - n.z0) / (n.z1 - n.z0), u = (a * 256) | 0, v = (b * 256) | 0, q = (v * 256 + u) * 4;
      const shade = !wooded(q);
      if (shade && !(shady(q) && inShade(u, v, a, b))) continue;
      // Couleur adoucie avec les voisins ; un arbre isolé est plutôt un feuillu ou un buisson.
      let r = 0, g = 0, bl = 0, k = 0, around = 0;
      for (const [du, dv] of [[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7]]) {
        const uu = Math.round(u + du * meter), vv = Math.round(v + dv * meter);
        if (uu < 0 || vv < 0 || uu > 255 || vv > 255) { around++; continue; }
        const s = (vv * 256 + uu) * 4;
        if (!wooded(s)) continue;
        const w = du || dv ? 1 : 2;
        r += px[s] * w; g += px[s + 1] * w; bl += px[s + 2] * w; k += w; around++;
      }
      if (shade) { r = 44; g = 53; bl = 38; around = 5; } else { r /= k; g /= k; bl /= k; }
      const y = H(a, b), t = hash(i, j, 3), pick = hash(i, j, 5), alone = around < 3;
      const cold = Math.min(1, Math.max(0, (y - 1700) / 600));      // vers la limite des forêts, les arbres rapetissent
      const fir = Math.min(0.96, Math.max(0.04, (y - 450) / 900 + (62 - g) / 80 + (stand(wx, wz) - 0.5) * 1.5 - (alone && y < 1200 ? 0.5 : 0)));
      const choose = kinds => kinds[Math.floor(pick * kinds.length)];
      let kind, h;
      if (alone && hash(i, j, 7) < 0.35 || hash(i, j, 7) < cold * 0.6) { kind = KIND.bush[0]; h = 2.2 + t * 2.5; }
      else if (hash(i, j, 4) < fir) { kind = hash(i, j, 8) < (y < 900 ? 0.4 : 0.12) ? KIND.pine[0] : choose(KIND.spruce); h = 10 + t * 11; }
      else if (hash(i, j, 8) < 0.06 && y < 900) { kind = KIND.poplar[0]; h = 13 + t * 8; }
      else { kind = choose(KIND.leafy); h = (alone ? 6 : 8.5) + t * 7; }
      list.push([wx, y - 0.25, wz, h * (1 - 0.5 * cold) * (far ? 1.15 : 1), kind, pick * 7 % 1, extra, r, g, bl * 0.85]);
    }
    if (list.length) n.mesh.add(this.forest.tile(list));
  }

  request(n, dist) {
    if (n.state === 'empty' || (n.state === 'failed' && performance.now() > n.retryAt)) {
      this.queue.push({ n, dist });
    }
  }

  free(n) {
    if (n.children) { n.children.forEach(c => this.free(c)); n.children = null; }
    if (n.mesh) {
      this.group.remove(n.mesh);
      n.mesh.children.forEach(t => t.geometry.dispose());
      n.mesh.geometry.dispose();
      n.mesh.material.map?.dispose();
      n.mesh.material.dispose();
      n.mesh = null;
    }
    n.px = null;
    n.state = 'empty';
  }

  visit(n, x, z, detail) {
    const dx = Math.max(n.x0 - x, 0, x - n.x1), dz = Math.max(n.z0 - z, 0, z - n.z1);
    const dist = Math.hypot(dx, dz);
    const split = n.z < this.maxZoom && dist < (n.x1 - n.x0) * detail;
    if (n.state !== 'ready') { this.request(n, dist); return; }
    if (split) {
      n.children ??= [0, 1, 2, 3].map(i => this.node(n.z + 1, n.x * 2 + (i & 1), n.y * 2 + (i >> 1), n));
      if (n.children.every(c => c.state === 'ready')) {
        n.mesh.visible = false;
        n.children.forEach(c => this.visit(c, x, z, detail));
        return;
      }
      n.children.forEach(c => this.request(c, dist));
    } else if (n.children && dist > (n.x1 - n.x0) * detail * 1.3) {
      n.children.forEach(c => this.free(c));
      n.children = null;
    }
    n.mesh.visible = true;
    n.children?.forEach(c => this.hide(c));
  }

  hide(n) {
    if (n.mesh) n.mesh.visible = false;
    n.children?.forEach(c => this.hide(c));
  }

  /** À appeler régulièrement avec la position du pilote. */
  update(x, z, detail = 1.3) {
    this.queue.length = 0;
    this.roots.forEach(n => this.visit(n, x, z, detail));
    // Le fond du paysage, puis ce qui paraît le plus grossier vu d'ici : d'abord sous les pieds, puis de plus en plus loin.
    const rank = ({ n, dist }) => n.z === ROOT_ZOOM ? -1 : dist / (n.x1 - n.x0);
    this.queue.sort((a, b) => rank(a) - rank(b) || a.n.z - b.n.z || a.dist - b.dist);
    this.pump();
    const t = this.tileOf(DEM_ZOOM, x, z);
    this.dem(DEM_ZOOM, t.x, t.y);
    const f = this.tileOf(FINE_ZOOM, x, z);
    this.dem(FINE_ZOOM, f.x, f.y);
  }

  pump() {
    while (this.loading < 8 && this.queue.length) {
      const { n } = this.queue.shift();
      if (n.state === 'loading' || n.state === 'ready') continue;
      this.loading++;
      this.build(n).finally(() => { this.loading--; if (!this.disposed) this.pump(); });
    }
  }

  /** Zoom de la tuile affichée à cet endroit (0 : rien). */
  shownAt(x, z) {
    let n = this.roots.find(r => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1);
    while (n && !n.mesh?.visible) n = n.children?.find(c => x >= c.x0 && x < c.x1 && z >= c.z0 && z < c.z1);
    return n ? n.z : 0;
  }

  get busy() { return this.loading + this.queue.length; }
  get ready() { return this.roots.every(n => n.state === 'ready'); }

  dispose() {
    this.disposed = true;
    this.queue.length = 0;
    this.roots.forEach(n => this.free(n));
    this.group.removeFromParent();
  }
}
