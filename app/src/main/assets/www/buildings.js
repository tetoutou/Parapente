// Bâtiments en volume : contours et hauteurs d'OpenStreetMap, toits teintés d'après la photo aérienne.
import * as THREE from './three.module.js';
import { photoColor } from './atmosphere.js';

const ZOOM = 14;           // même découpage que le relief précis
const CELL = 40;           // grille de recherche des collisions, en mètres

// ---------- Lecture des tuiles vectorielles (format MVT) ----------
class Reader {
  constructor(bytes) { this.b = bytes; this.i = 0; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  get more() { return this.i < this.b.length; }
  varint() {
    let r = 0, s = 1, c;
    do { c = this.b[this.i++]; r += (c & 127) * s; s *= 128; } while (c > 127);
    return r;
  }
  bytes() { const n = this.varint(); this.i += n; return this.b.subarray(this.i - n, this.i); }
  /** Appelle visit(champ, type) pour chaque champ ; visit renvoie true s'il a lu la valeur. */
  each(visit) {
    while (this.more) {
      const key = this.varint(), type = key & 7;
      if (visit(key >> 3, type)) continue;
      if (type === 0) this.varint(); else if (type === 1) this.i += 8;
      else if (type === 2) this.bytes(); else if (type === 5) this.i += 4; else throw new Error('tuile illisible');
    }
  }
}

function readValue(bytes) {
  const r = new Reader(bytes);
  let v = null;
  r.each((f, type) => {
    if (type === 5) { v = r.view.getFloat32(r.i, true); r.i += 4; }
    else if (type === 1) { v = r.view.getFloat64(r.i, true); r.i += 8; }
    else if (type === 0) { v = r.varint(); if (f === 6) v = v % 2 ? -(v + 1) / 2 : v / 2; }
    else { r.bytes(); }
    return true;
  });
  return v;
}

const area2 = ring => {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return s;
};

function readRings(bytes) {
  const r = new Reader(bytes), rings = [];
  let x = 0, y = 0, ring = null;
  const delta = () => { const v = r.varint(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  while (r.more) {
    const command = r.varint(), op = command & 7, n = command >> 3;
    if (op === 7) { if (ring?.length > 2) rings.push(ring); ring = null; continue; }
    for (let i = 0; i < n; i++) {
      x += delta(); y += delta();
      if (op === 1) ring = [];
      ring.push([x, y]);
    }
  }
  return rings;
}

/** Bâtiments d'une tuile : { outer, holes, height, base }, coordonnées entre 0 et 1. */
export function readBuildings(buffer) {
  const out = [], tile = new Reader(new Uint8Array(buffer));
  tile.each((f, type) => {
    if (f !== 3 || type !== 2) return false;
    const layer = new Reader(tile.bytes()), keys = [], values = [], features = [];
    let name = '', extent = 4096;
    const text = b => new TextDecoder().decode(b);
    layer.each((k, t) => {
      if (k === 1) name = text(layer.bytes());
      else if (k === 2) features.push(layer.bytes());
      else if (k === 3) keys.push(text(layer.bytes()));
      else if (k === 4) values.push(readValue(layer.bytes()));
      else if (k === 5 && t === 0) extent = layer.varint();
      else return false;
      return true;
    });
    if (name !== 'building') return true;
    for (const bytes of features) {
      const r = new Reader(bytes), props = {};
      let rings = [];
      r.each((k, t) => {
        if (k === 2 && t === 2) {
          const tags = new Reader(r.bytes());
          while (tags.more) { const a = keys[tags.varint()]; props[a] = values[tags.varint()]; }
        } else if (k === 4 && t === 2) rings = readRings(r.bytes());
        else return false;
        return true;
      });
      if (props.hide_3d) continue;
      let last = null;
      for (const ring of rings) {
        const unit = ring.map(([x, y]) => [x / extent, y / extent]);
        if (area2(ring) > 0) {
          last = { outer: unit, holes: [], height: props.render_height || 6, base: props.render_min_height || 0 };
          out.push(last);
        } else last?.holes.push(unit);
      }
    }
    return true;
  });
  return out;
}

// ---------- Volumes ----------
/** Rectangle orienté selon le plus long côté : centre, demi-dimensions, axe, et part remplie par le contour. */
export function fitRectangle(ring) {
  let best = 0, ax = 1, az = 0;
  ring.forEach(([x, z], i) => {
    const [x2, z2] = ring[(i + 1) % ring.length], d = Math.hypot(x2 - x, z2 - z);
    if (d > best) { best = d; ax = (x2 - x) / d; az = (z2 - z) / d; }
  });
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const [x, z] of ring) {
    const a = x * ax + z * az, b = -x * az + z * ax;
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  let l = (a1 - a0) / 2, w = (b1 - b0) / 2;
  const a = (a0 + a1) / 2, b = (b0 + b1) / 2, x = a * ax - b * az, z = a * az + b * ax;
  const fill = Math.abs(area2(ring)) / 2 / Math.max(1e-6, 4 * l * w);
  if (w > l) { [l, w] = [w, l]; [ax, az] = [-az, ax]; }
  return { x, z, l, w, ax, az, fill };
}

const WALLS = [[0.86, 0.80, 0.69], [0.90, 0.87, 0.80], [0.80, 0.72, 0.58], [0.84, 0.82, 0.78], [0.74, 0.68, 0.60], [0.88, 0.82, 0.74]];
const ROOFS = [[0.50, 0.27, 0.18], [0.42, 0.25, 0.19], [0.33, 0.31, 0.31], [0.46, 0.33, 0.25]];

class Volume {
  constructor() { this.pos = []; this.col = []; this.wall = []; }
  /** Triangle ; facade : [le long du mur, hauteur] par sommet, sinon toit. */
  tri(a, b, c, color, facade = null, width = 0, top = 0) {
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) {
      this.col.push(color.r, color.g, color.b);
      if (facade) this.wall.push(facade[i][0], facade[i][1], width, top); else this.wall.push(0, 0, 0, 0);
    }
  }
  side(x0, z0, x1, z1, y0, y1, color, floor) {
    const w = Math.hypot(x1 - x0, z1 - z0), a = [x0, y0, z0], b = [x1, y0, z1], c = [x1, y1, z1], d = [x0, y1, z0];
    const lo = y0 - floor, hi = y1 - floor;
    this.tri(a, c, b, color, [[0, lo], [w, hi], [w, lo]], w, hi);
    this.tri(a, d, c, color, [[0, lo], [0, hi], [w, hi]], w, hi);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aWall', new THREE.Float32BufferAttribute(this.wall, 4));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Ajoute un bâtiment. outer et holes en mètres ; ground : altitude du sol, low : point le plus bas.
 * Petites maisons : toit à deux pans ou en pointe. Grands bâtiments : toit plat.
 * Renvoie l'altitude à partir de laquelle on le survole.
 */
export function addBuilding(v, { outer, holes, height, base }, ground, low, wall, roof) {
  const size = Math.abs(area2(outer)) / 2, foot = base ? ground + base : low - 1.5, top = ground + height;
  const box = fitRectangle(outer);
  const small = !holes.length && !base && height <= 16;
  if (small && size < 900 && box.fill > 0.78 && box.w > 1.2) {
    const rise = Math.min(box.w * 0.62, height * 0.45, 5), eave = top - rise, o = 0.45;
    const at = (a, b, y) => [box.x + a * box.ax - b * box.az, y, box.z + a * box.az + b * box.ax];
    const { l, w } = box, k = [[-l, -w], [l, -w], [l, w], [-l, w]].map(([a, b]) => at(a, b, 0));
    for (let i = 0; i < 4; i++) { const p = k[i], q = k[(i + 1) % 4]; v.side(p[0], p[2], q[0], q[2], foot, eave, wall, ground); }
    for (const s of [-1, 1]) v.tri(at(s * l, -w, eave), at(s * l, w, eave), at(s * l, 0, top), wall);
    const drop = eave - o * rise / box.w;
    for (const s of [-1, 1]) {
      const a = at(-l - o, s * (w + o), drop), b = at(l + o, s * (w + o), drop), c = at(l + o, 0, top + 0.08), d = at(-l - o, 0, top + 0.08);
      if (s > 0) { v.tri(a, b, c, roof); v.tri(a, c, d, roof); } else { v.tri(a, c, b, roof); v.tri(a, d, c, roof); }
    }
    return eave + rise / 2;
  }
  let cx = 0, cz = 0;
  for (const [x, z] of outer) { cx += x / outer.length; cz += z / outer.length; }
  const sign = Math.sign(area2(outer));
  const star = outer.every(([x, z], i) => {
    const [x2, z2] = outer[(i + 1) % outer.length];
    return ((x - cx) * (z2 - cz) - (x2 - cx) * (z - cz)) * sign > 0;
  });
  const tent = small && size < 600 && star, rise = tent ? Math.min(0.2 * Math.sqrt(size), 3) : 0;
  const rim = top - rise;
  for (const ring of [outer, ...holes]) ring.forEach(([x, z], i) => {
    const [x2, z2] = ring[(i + 1) % ring.length];
    v.side(x, z, x2, z2, foot, rim, wall, ground);
  });
  if (tent) {
    outer.forEach(([x, z], i) => { const [x2, z2] = outer[(i + 1) % outer.length]; v.tri([x, rim, z], [cx, top, cz], [x2, rim, z2], roof); });
  } else {
    const flat = [outer, ...holes].map(r => r.map(([x, z]) => new THREE.Vector2(x, z))), all = [outer, ...holes].flat();
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) {
      v.tri([all[a][0], top, all[a][1]], [all[c][0], top, all[c][1]], [all[b][0], top, all[b][1]], roof);
    }
  }
  return top - rise / 2;
}

/** Murs avec fenêtres dessinées par étage, visibles de près. */
function material() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aWall; varying vec4 vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = aWall;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vWall;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vWall.z > 0.) {
          diffuseColor.rgb *= .72 + .28 * smoothstep(-.5, 2.5, vWall.y);
          float n = floor(vWall.z / 3.1), floors = floor((vWall.w + .3) / 2.9);
          if (n > 0. && vWall.y > 0. && vWall.y < floors * 2.9) {
            vec2 q = vec2(vWall.x / vWall.z * n, vWall.y / 2.9), e = max(fwidth(q), vec2(.001));
            vec2 d = abs(fract(q) - vec2(.5, .56));
            vec2 glass = smoothstep(vec2(.17, .24) + e, vec2(.17, .24) - e, d), frame = smoothstep(vec2(.21, .28) + e, vec2(.21, .28) - e, d);
            float far = smoothstep(.25, .9, max(e.x, e.y));
            float pane = mix(glass.x * glass.y, .16, far), edge = mix(frame.x * frame.y, .2, far);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .60, .56), edge * .6);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.055, .075, .10), pane * .9);
          }
        }`);
  };
  return m;
}

const inside = (ring, x, z) => {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) odd = !odd;
  }
  return odd;
};

export class Buildings {
  /** Construit autour du pilote, par tuiles. fine : plus loin, toits mieux colorés. */
  constructor(scene, terrain, fine) {
    this.terrain = terrain;
    this.reach = fine ? 4200 : 2200;
    this.photoZoom = fine ? 16 : 15;
    this.tiles = new Map();
    this.loading = 0;
    this.disposed = false;
    this.group = new THREE.Group();
    this.material = material();
    scene.add(this.group);
  }

  update(x, z, most = 2) {
    const { terrain } = this, here = terrain.tileOf(ZOOM, x, z), wanted = [];
    const [x0, z0] = terrain.corner(ZOOM, here.x, here.y), [x1] = terrain.corner(ZOOM, here.x + 1, here.y);
    const size = x1 - x0, n = Math.ceil(this.reach / size);
    const away = (i, j) => Math.hypot(Math.max(x0 + i * size - x, 0, x - x0 - (i + 1) * size), Math.max(z0 + j * size - z, 0, z - z0 - (j + 1) * size));
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const d = away(i, j);
      if (d < this.reach) wanted.push([d, here.x + i, here.y + j]);
    }
    for (const [key, t] of this.tiles) {
      if (away(t.x - here.x, t.y - here.y) > this.reach * 1.4 || (t.failed && performance.now() > t.retryAt)) this.free(key);
    }
    wanted.sort((a, b) => a[0] - b[0]);
    for (const [, tx, ty] of wanted) {
      if (this.loading >= most) break;
      const key = `${tx}/${ty}`;
      if (this.tiles.has(key)) continue;
      const t = { x: tx, y: ty, mesh: null, cells: new Map(), failed: false };
      this.tiles.set(key, t);
      this.loading++;
      this.build(t).catch(() => { t.failed = true; t.retryAt = performance.now() + 20000; }).finally(() => { this.loading--; });
    }
  }

  gone(t) { return this.disposed || this.tiles.get(`${t.x}/${t.y}`) !== t; }

  async build(t) {
    const [response, dem] = await Promise.all([fetch(`osm/${ZOOM}/${t.x}/${t.y}`), this.terrain.dem(ZOOM, t.x, t.y)]);
    if (!response.ok || !dem) throw new Error('indisponible');
    const list = readBuildings(await response.arrayBuffer());
    if (!list.length || this.gone(t)) return;
    const photo = await this.photo(t);
    if (this.gone(t)) return;

    const [x0, z0] = this.terrain.corner(ZOOM, t.x, t.y), [x1, z1] = this.terrain.corner(ZOOM, t.x + 1, t.y + 1);
    const place = ring => ring.map(([u, v]) => [x0 + u * (x1 - x0), z0 + v * (z1 - z0)]);
    const volume = new Volume(), wall = new THREE.Color(), roof = new THREE.Color();
    let since = performance.now();
    for (const b of list) {
      let u = 0, w = 0;
      for (const [a, c] of b.outer) { u += a / b.outer.length; w += c / b.outer.length; }
      if (u < 0 || u >= 1 || w < 0 || w >= 1) continue;      // appartient à la tuile voisine
      const outer = place(b.outer), size = Math.abs(area2(outer)) / 2;
      if (size < 12) continue;
      if (outer.some(([x, z]) => Math.hypot(x, z) < 22) || inside(outer, 0, 0)) continue;   // aire de décollage
      const ys = outer.map(([x, z]) => this.terrain.heightAt(x, z));
      const low = Math.min(...ys), ground = ys.reduce((s, y) => s + y, 0) / ys.length;
      const h = Math.sin(outer[0][0] * 12.9 + outer[0][1] * 78.2) * 43758.5, q = h - Math.floor(h);
      wall.setRGB(...WALLS[Math.floor(q * WALLS.length)], THREE.SRGBColorSpace);
      this.roofColor(roof, photo, b, u, w, q);
      const top = addBuilding(volume, { ...b, outer, holes: b.holes.map(place) }, ground, low, wall, roof);
      this.remember(t, outer, top);
      // Découpé en petits morceaux pour ne pas bloquer l'image.
      if (performance.now() - since > 5) {
        await new Promise(r => { setTimeout(r, 12); });
        if (this.gone(t)) return;
        since = performance.now();
      }
    }
    if (!volume.pos.length) return;
    t.mesh = new THREE.Mesh(volume.geometry(), this.material);
    this.group.add(t.mesh);
  }

  /** Photo de la tuile, assemblée, pour y lire la couleur des toits. */
  async photo(t) {
    const k = 2 ** (this.photoZoom - ZOOM), c = document.createElement('canvas');
    c.width = c.height = 256 * k;
    const g = c.getContext('2d', { willReadFrequently: true });
    const all = [];
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
      all.push(this.terrain.source.tile(this.photoZoom, t.x * k + i, t.y * k + j)
        .then(img => { if (img) g.drawImage(img, i * 256, j * 256, 256, 256); }).catch(() => {}));
    }
    await Promise.all(all);
    return { size: c.width, data: g.getImageData(0, 0, c.width, c.width).data };
  }

  roofColor(out, photo, b, u, v, q) {
    let r = 0, g = 0, bl = 0, n = 0;
    const points = [[u, v], ...b.outer.slice(0, 4).map(([a, c]) => [(a + u) / 2, (c + v) / 2])];
    for (const [a, c] of points) {
      const i = (Math.floor(c * photo.size) * photo.size + Math.floor(a * photo.size)) * 4;
      if (!photo.data[i + 3]) continue;
      r += photo.data[i]; g += photo.data[i + 1]; bl += photo.data[i + 2]; n++;
    }
    if (n) { r /= n; g /= n; bl /= n; }
    // Arbre, ombre ou photo absente : une teinte de toit courante.
    if (!n || g > r * 1.04 || r + g + bl < 170) out.setRGB(...ROOFS[Math.floor(q * 97) % ROOFS.length], THREE.SRGBColorSpace);
    else photoColor(out, r, g, bl, 0.8);
  }

  remember(t, ring, top) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of ring) { a0 = Math.min(a0, x); a1 = Math.max(a1, x); b0 = Math.min(b0, z); b1 = Math.max(b1, z); }
    const entry = { ring, top };
    for (let i = Math.floor(a0 / CELL); i <= a1 / CELL; i++) for (let j = Math.floor(b0 / CELL); j <= b1 / CELL; j++) {
      const key = `${i},${j}`;
      if (t.cells.has(key)) t.cells.get(key).push(entry); else t.cells.set(key, [entry]);
    }
  }

  /** Altitude du toit à cet endroit, ou -Infinity. */
  topAt(x, z) {
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    let top = -Infinity;
    for (const t of this.tiles.values()) {
      if (!t.mesh) continue;
      for (const b of t.cells.get(key) ?? []) if (b.top > top && inside(b.ring, x, z)) top = b.top;
    }
    return top;
  }

  free(key) {
    const t = this.tiles.get(key);
    this.tiles.delete(key);
    if (t.mesh) { this.group.remove(t.mesh); t.mesh.geometry.dispose(); }
  }

  dispose() {
    this.disposed = true;
    [...this.tiles.keys()].forEach(k => this.free(k));
    this.material.dispose();
    this.group.removeFromParent();
  }
}
