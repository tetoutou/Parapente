// Carte tactile pour choisir un décollage n'importe où.
import { mapTile } from './imagery.js';

const MIN = 2, MAX = 17;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class PickMap {
  constructor(el, onPick) {
    this.el = el;
    this.layer = 'carte';
    this.zoom = 5.4;
    this.tiles = new Map();
    this.pin = null;
    this.marker = document.createElement('div');
    this.marker.className = 'marker hidden';
    this.marker.innerHTML = '<i></i>';
    el.append(this.marker);
    [this.x, this.y] = PickMap.world(46.4, 3);      // centre, en fraction du monde

    const pointers = new Map();
    let moved = 0;
    const local = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId);
      if (!pointers.size) moved = 0; else moved = 99;
      pointers.set(e.pointerId, local(e));
    });
    el.addEventListener('pointermove', e => {
      const before = pointers.get(e.pointerId);
      if (!before) return;
      const now = local(e);
      moved += Math.hypot(now[0] - before[0], now[1] - before[1]);
      if (pointers.size === 1) {
        this.pan(before[0] - now[0], before[1] - now[1]);
      } else {
        const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
        const d0 = Math.hypot(before[0] - other[0], before[1] - other[1]);
        const d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
        if (d0 > 5 && d1 > 5) this.zoomAt((now[0] + other[0]) / 2, (now[1] + other[1]) / 2, Math.log2(d1 / d0));
      }
      pointers.set(e.pointerId, now);
    });
    const end = e => {
      if (!pointers.delete(e.pointerId)) return;
      if (e.type === 'pointerup' && moved < 8) {
        const [px, py] = local(e);
        const s = this.scale;
        const [lat, lon] = PickMap.geo(this.x + (px - el.clientWidth / 2) / s, this.y + (py - el.clientHeight / 2) / s);
        this.setPin(lat, lon);
        onPick(lat, lon);
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(...local(e), -e.deltaY / 300); }, { passive: false });
  }

  static world(lat, lon) {
    return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2];
  }
  static geo(x, y) {
    return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI, ((x % 1 + 1) % 1) * 360 - 180];
  }
  get scale() { return 256 * 2 ** this.zoom; }

  pan(dx, dy) {
    this.x = (this.x + dx / this.scale + 1) % 1;
    this.y = clamp(this.y + dy / this.scale, 0.02, 0.98);
    this.draw();
  }
  zoomAt(px, py, delta) {
    const ox = px - this.el.clientWidth / 2, oy = py - this.el.clientHeight / 2, before = this.scale;
    this.zoom = clamp(this.zoom + delta, MIN, MAX);
    this.x += ox / before - ox / this.scale;
    this.y = clamp(this.y + oy / before - oy / this.scale, 0.02, 0.98);
    this.draw();
  }
  go(lat, lon, zoom) {
    [this.x, this.y] = PickMap.world(lat, lon);
    this.zoom = zoom;
    this.draw();
  }
  setPin(lat, lon) { this.pin = [lat, lon]; this.arrow(null); this.draw(); }
  /** Flèche dans le sens de la pente, ou rien. */
  arrow(degrees) {
    this.marker.classList.toggle('dir', degrees !== null);
    this.marker.style.setProperty('--dir', `${degrees ?? 0}deg`);
  }
  setLayer(layer) {
    this.layer = layer;
    this.tiles.forEach(t => t.box.remove());
    this.tiles.clear();
    this.draw();
  }

  draw() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w) return;
    const z = Math.round(this.zoom), n = 2 ** z, size = this.scale / n;
    const x0 = Math.floor(this.x * n - w / 2 / size), x1 = Math.floor(this.x * n + w / 2 / size);
    const y0 = Math.max(0, Math.floor(this.y * n - h / 2 / size));
    const y1 = Math.min(n - 1, Math.floor(this.y * n + h / 2 / size));
    const wanted = new Set();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const key = `${z}/${x}/${y}`;
      wanted.add(key);
      if (this.tiles.has(key)) continue;
      const box = document.createElement('div');
      box.className = 'tile';
      const tile = { box, z, x, y, done: false };
      this.tiles.set(key, tile);
      this.el.prepend(box);
      mapTile(this.layer, z, (x % n + n) % n, y).then(img => {
        if (img) box.append(img);
        tile.done = true;
        this.prune();
      });
    }
    this.wanted = wanted;
    this.prune();
    this.tiles.forEach(t => {
      const s = this.scale / 2 ** t.z;
      t.box.style.transform = `translate(${(t.x - this.x * 2 ** t.z) * s + w / 2}px,${(t.y - this.y * 2 ** t.z) * s + h / 2}px) scale(${s / 256 * 1.003})`;
      t.box.style.zIndex = t.z === z ? 2 : 1;
    });
    this.marker.classList.toggle('hidden', !this.pin);
    if (this.pin) {
      const [px, py] = PickMap.world(...this.pin);
      this.marker.style.left = `${(px - this.x) * this.scale + w / 2}px`;
      this.marker.style.top = `${(py - this.y) * this.scale + h / 2}px`;
    }
  }
  /** Garde les anciennes tuiles tant que les nouvelles ne sont pas là. */
  prune() {
    const ready = [...this.wanted].every(k => this.tiles.get(k)?.done);
    this.tiles.forEach((t, key) => {
      if (!this.wanted.has(key) && (ready || this.tiles.size > 150)) { t.box.remove(); this.tiles.delete(key); }
    });
  }
}
