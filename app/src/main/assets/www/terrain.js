// Relief et photos aériennes chargés par tuiles autour du pilote.
import * as THREE from './three.module.js';
import { loadImage } from './imagery.js';

const R = 6378137;
const WORLD = 2 * Math.PI * R;
const ROOT_ZOOM = 11;
const MAX_ZOOM = 17;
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

export class Terrain {
  /** photos : fournisseur de tuiles (voir imagery.js), inutile pour lire seulement le relief. */
  constructor(scene, lat, lon, photos = null) {
    this.source = photos;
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

  node(z, x, y) {
    const [x0, z0] = this.corner(z, x, y), [x1, z1] = this.corner(z, x + 1, y + 1);
    return { z, x, y, x0, z0, x1, z1, mesh: null, state: 'empty', children: null };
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
    for (let zoom = DEM_ZOOM; zoom >= ROOT_ZOOM; zoom--) {
      const t = this.tileOf(zoom, x, z);
      const d = this.dems.get(`${zoom}/${t.x}/${t.y}`);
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
    const dz = Math.min(n.z, DEM_ZOOM), m = 2 ** (n.z - dz);
    const [d, img] = await Promise.all([
      this.dem(dz, Math.floor(n.x / m), Math.floor(n.y / m)),
      this.source.tile(n.z, n.x, n.y),
    ]);
    if (this.disposed || n.state !== 'loading') return;
    if (!d) { n.state = 'failed'; n.retryAt = performance.now() + 5000; this.failures++; return; }

    const H = (u, v) => sample(d, ((n.x % m) + u) / m, ((n.y % m) + v) / m);
    const side = GRID + 3, size = n.x1 - n.x0;
    const geo = new THREE.PlaneGeometry(1, 1, side - 1, side - 1);
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let j = 0; j < side; j++) for (let k = 0; k < side; k++) {
      const u = Math.min(1, Math.max(0, (k - 1) / GRID)), v = Math.min(1, Math.max(0, (j - 1) / GRID));
      const skirt = k === 0 || j === 0 || k === side - 1 || j === side - 1;   // cache les raccords
      pos.setXYZ(j * side + k, n.x0 + size * u, H(u, v) - (skirt ? size * 0.04 : 0), n.z0 + (n.z1 - n.z0) * v);
      uv.setXY(j * side + k, u, 1 - v);
    }
    geo.computeBoundingSphere();
    let tex = null;
    if (img) {
      tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      this.photos++;
    }
    n.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : 0x56704a }));
    n.mesh.visible = false;
    this.group.add(n.mesh);
    if (img && n.z >= 16) this.plant(n, pixels(img), H);
    n.state = 'ready';
  }

  /** Pose des arbres là où la photo est vert sombre. */
  plant(n, px, H) {
    let seed = (n.x * 31 + n.y * 17) % 2147483646 + 1;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const list = [], step = 8 / (n.x1 - n.x0);
    for (let u = 0; u < 1; u += step) for (let v = 0; v < 1; v += step) {
      const a = u + (rand() - 0.5) * step, b = v + (rand() - 0.5) * step;
      if (a < 0 || a >= 1 || b < 0 || b >= 1) continue;
      const wx = n.x0 + (n.x1 - n.x0) * a, wz = n.z0 + (n.z1 - n.z0) * b;
      if (this.clearings.some(c => Math.hypot(wx - c.x, wz - c.z) < c.r)) continue;
      const q = (((b * 256) | 0) * 256 + ((a * 256) | 0)) * 4, r = px[q], g = px[q + 1], bl = px[q + 2];
      if (g < 105 && g > r + 3 && g > bl * 0.92 && bl < r + 10 && r < 90) list.push([a, b, 5 + rand() * 6, r, g, bl]);
    }
    if (!list.length) return;
    const trees = new THREE.InstancedMesh(Terrain.treeGeometry(), new THREE.MeshLambertMaterial(), list.length);
    const m = new THREE.Matrix4(), c = new THREE.Color(), q = new THREE.Quaternion();
    list.forEach(([a, b, h, r, g, bl], i) => {
      m.compose(new THREE.Vector3(n.x0 + (n.x1 - n.x0) * a, H(a, b) - 0.5, n.z0 + (n.z1 - n.z0) * b), q,
        new THREE.Vector3(h * 0.8, h, h * 0.8));
      trees.setMatrixAt(i, m);
      trees.setColorAt(i, c.setRGB(r / 255, g / 255 * 1.05, bl / 255 * 0.8, THREE.SRGBColorSpace));
    });
    trees.computeBoundingSphere();
    n.mesh.add(trees);
  }

  static treeGeometry() {
    if (!Terrain.tree) {
      const g = new THREE.ConeGeometry(0.34, 1, 6, 2);
      g.translate(0, 0.5, 0);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + 0.3 * Math.sin(i * 12.9);
        p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
      }
      g.computeVertexNormals();
      Terrain.tree = g;
    }
    return Terrain.tree;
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
      n.mesh.children.forEach(t => { t.material.dispose(); t.dispose(); });
      n.mesh.geometry.dispose();
      n.mesh.material.map?.dispose();
      n.mesh.material.dispose();
      n.mesh = null;
    }
    n.state = 'empty';
  }

  visit(n, x, z, detail) {
    const dx = Math.max(n.x0 - x, 0, x - n.x1), dz = Math.max(n.z0 - z, 0, z - n.z1);
    const dist = Math.hypot(dx, dz);
    const split = n.z < MAX_ZOOM && dist < (n.x1 - n.x0) * detail;
    if (n.state !== 'ready') { this.request(n, dist); return; }
    if (split) {
      n.children ??= [0, 1, 2, 3].map(i => this.node(n.z + 1, n.x * 2 + (i & 1), n.y * 2 + (i >> 1)));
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
