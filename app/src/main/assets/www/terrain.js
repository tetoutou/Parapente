// Relief et photos aériennes chargés par tuiles autour du pilote.
import * as THREE from './three.module.js';
import { loadImage } from './imagery.js';
import { terrainMaterial, photoColor } from './atmosphere.js';

const R = 6378137;
const WORLD = 2 * Math.PI * R;
const ROOT_ZOOM = 11;
const DEM_ZOOM = 14;
const GRID = 32;

function pixels(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 256, 256);
  return ctx.getImageData(0, 0, 256, 256).data;
}

function sample(d, u, v) {
  const fx = Math.min(254.999, Math.max(0, u * 256 - 0.5));
  const fy = Math.min(254.999, Math.max(0, v * 256 - 0.5));
  const i = fx | 0, j = fy | 0, a = fx - i, b = fy - j;
  const at = (x, y) => d[y * 256 + x];
  return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
}

/** Assemble des volumes, les bosselle et assombrit leur base. */
function shape(parts, bump, tone) {
  const pos = [], index = [], col = [];
  for (const g of parts) {
    const base = pos.length / 3, p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = bump(x, y, z, i % 7 + 1);
      pos.push(x * k, y, z * k);
      col.push(tone(y), tone(y), tone(y));
    }
    for (const i of g.index.array) index.push(base + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export class Terrain {
  static treeMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  /** photos : fournisseur de tuiles (voir imagery.js), inutile pour lire seulement le relief. */
  constructor(scene, lat, lon, photos = null, maxZoom = 18) {
    this.source = photos;
    this.maxZoom = Math.min(maxZoom, Math.max(17, photos?.max ?? 17));
    this.version = 0;           // change quand une photo plus fine arrive près du sol
    this.clearings = [];        // zones sans arbres : { x, z, r }
    this.group = new THREE.Group();
    scene.add(this.group);
    this.k = Math.cos(lat * Math.PI / 180);
    [this.ox, this.oy] = this.mercator(lat, lon);
    this.dems = new Map();      // clé -> Float32Array (ou null si absente)
    this.pending = new Map();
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
      this.pending.set(key, loadImage(`dem/${key}`).then(img => {
        this.pending.delete(key);
        if (!img) return null;           // on réessaiera
        const p = pixels(img), h = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) h[i] = p[i * 4] * 256 + p[i * 4 + 1] + p[i * 4 + 2] / 256 - 32768;
        this.dems.set(key, h);
        return h;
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
    await Promise.all(jobs);
  }

  /** Altitude du sol ; utilise la tuile la plus précise déjà chargée. */
  heightAt(x, z) {
    // Cas courant : même tuile précise qu'à l'appel précédent.
    const n = 2 ** DEM_ZOOM;
    const tx = ((x / this.k + this.ox) + WORLD / 2) / WORLD * n, ty = (WORLD / 2 - (this.oy - z / this.k)) / WORLD * n;
    const fx = Math.floor(tx), fy = Math.floor(ty);
    if (fx === this.lastX && fy === this.lastY) return sample(this.lastDem, tx - fx, ty - fy);
    for (let zoom = DEM_ZOOM; zoom >= ROOT_ZOOM; zoom--) {
      const t = this.tileOf(zoom, x, z);
      const d = this.dems.get(`${zoom}/${t.x}/${t.y}`);
      if (d) {
        if (zoom === DEM_ZOOM) { this.lastX = t.x; this.lastY = t.y; this.lastDem = d; }
        return sample(d, t.u, t.v);
      }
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
    const dz = Math.min(n.z, DEM_ZOOM), m = 2 ** (n.z - dz);
    let [d, img] = await Promise.all([
      this.dem(dz, Math.floor(n.x / m), Math.floor(n.y / m)),
      this.source.tile(n.z, n.x, n.y, n.z > 17),
    ]);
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
    if (img && n.z >= 16) {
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

  /** Pose des arbres là où la photo est vert sombre. Leur place ne dépend pas de la finesse de la tuile. */
  plant(n, px, H) {
    const firs = [], leafy = [], STEP = 8, size = n.x1 - n.x0;
    const hash = (i, j, k) => { const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
    for (let i = Math.floor(n.x0 / STEP); i * STEP < n.x1; i++) for (let j = Math.floor(n.z0 / STEP); j * STEP < n.z1; j++) {
      const wx = (i + hash(i, j, 1)) * STEP, wz = (j + hash(i, j, 2)) * STEP;
      if (wx < n.x0 || wx >= n.x1 || wz < n.z0 || wz >= n.z1) continue;
      if (this.clearings.some(c => Math.hypot(wx - c.x, wz - c.z) < c.r)) continue;
      const a = (wx - n.x0) / size, b = (wz - n.z0) / (n.z1 - n.z0);
      const q = (((b * 256) | 0) * 256 + ((a * 256) | 0)) * 4, r = px[q], g = px[q + 1], bl = px[q + 2];
      if (!(g < 105 && g > r + 3 && g > bl * 0.92 && bl < r + 10 && r < 90)) continue;
      const y = H(a, b), t = hash(i, j, 3);
      // Résineux en altitude et dans les parties les plus sombres, feuillus ailleurs.
      const fir = hash(i, j, 4) < Math.min(0.92, Math.max(0.12, (y - 350) / 900 + (62 - g) / 90));
      (fir ? firs : leafy).push([wx, y - 0.4, wz, fir ? 8 + t * 9 : 6 + t * 5, hash(i, j, 5), r, g, bl]);
    }
    const m = new THREE.Matrix4(), c = new THREE.Color(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3(), s = new THREE.Vector3();
    for (const [list, geometry, wide] of [[firs, Terrain.firGeometry(), 0.85], [leafy, Terrain.leafyGeometry(), 1.05]]) {
      if (!list.length) continue;
      const trees = new THREE.InstancedMesh(geometry, Terrain.treeMaterial, list.length);
      list.forEach(([x, y, z, h, v, r, g, bl], i) => {
        m.compose(p.set(x, y, z), q.setFromAxisAngle(up, v * 6.28), s.set(h * wide * (0.85 + v * 0.3), h, h * wide));
        trees.setMatrixAt(i, m);
        photoColor(c, r, g, bl * 0.8, 1.5 + v * 0.7);
        if (list === leafy) { c.r *= 0.95 + v * 0.3; c.g *= 1.18; c.b *= 0.85; }
        trees.setColorAt(i, c);
      });
      trees.computeBoundingSphere();
      n.mesh.add(trees);
    }
  }

  /** Sapin : trois jupes superposées, sombres dessous. */
  static firGeometry() {
    return Terrain.fir ??= shape([[0.06, 0.52, 0.27], [0.32, 0.46, 0.21], [0.62, 0.38, 0.14]].map(([y, h, r], k) => {
      const g = new THREE.ConeGeometry(r, h, 7, 1, true);
      g.rotateY(k * 0.7); g.translate(0, y + h / 2, 0);
      return g;
    }), (x, y, z, i) => 1 + 0.16 * Math.sin(i * 12.9), y => 0.5 + 0.75 * y);
  }

  /** Feuillu : houppier bosselé. */
  static leafyGeometry() {
    if (!Terrain.leafy) {
      const balls = [[0, 0.68, 0, 0.27], [0.19, 0.46, 0.06, 0.24], [-0.14, 0.44, 0.15, 0.25], [-0.04, 0.5, -0.2, 0.23]];
      Terrain.leafy = shape(balls.map(([x, y, z, r], i) => {
        const g = new THREE.SphereGeometry(r, 6, 4);
        g.rotateY(i); g.scale(1, 1.1, 1); g.translate(x, y, z);
        return g;
      }), (x, y, z) => 1 + 0.16 * Math.sin(x * 23 + z * 17) * Math.cos(z * 21 + y * 19), y => 0.3 + 0.95 * y);
    }
    return Terrain.leafy;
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
      n.mesh.children.forEach(t => t.dispose());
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
    this.queue.sort((a, b) => a.n.z - b.n.z || a.dist - b.dist);
    this.pump();
    const t = this.tileOf(DEM_ZOOM, x, z);
    this.dem(DEM_ZOOM, t.x, t.y);
  }

  pump() {
    while (this.loading < 8 && this.queue.length) {
      const { n } = this.queue.shift();
      if (n.state === 'loading' || n.state === 'ready') continue;
      this.loading++;
      this.build(n).finally(() => { this.loading--; if (!this.disposed) this.pump(); });
    }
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
