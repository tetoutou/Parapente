// Rend l'air visible : filets de vent autour du pilote et zones colorées au sol.
// Tout vient du modèle qui porte la voile (meanAir) ; seules les boucles des rotors sont dessinées en plus.
import * as THREE from './three.module.js';
import { shared } from './atmosphere.js';
import { meanAir } from './flight.js';

const MAP = 48, STEP = 45;               // carte au sol : cases, taille d'une case en mètres
const MAP_HEIGHT = 40;                   // hauteur au-dessus du sol où l'air est lu
const UP = [0.10, 0.85, 0.30], DOWN = [0.15, 0.45, 1.0], ROTOR = [1.0, 0.09, 0.04], CALM = [0.95, 0.97, 1.0];

/** Couleur de l'air : rouge dans un rotor, vert s'il monte, bleu s'il descend. */
export function airColor(lift, wake) {
  const side = lift > 0 ? UP : DOWN, k = Math.min(1, Math.abs(lift) / 1.4), r = Math.min(1, Math.max(0, wake - 0.12) * 2.6);
  return CALM.map((c, i) => (c + (side[i] - c) * k) * (1 - r) + ROTOR[i] * r);
}

/**
 * Trace un filet d'air à partir d'un point. Générateur : un point calculé par étape.
 * Rend { x, y, z, t, color } ; t est le temps de parcours en secondes.
 */
export function* streamline(x, y, z, count, weather, heightAt) {
  let t = 0, turn = 0, roll = 0;
  for (let i = 0; i < count; i++) {
    const air = meanAir(x, y, z, weather, heightAt), h = Math.hypot(air.wx, air.wz);
    const inRotor = Math.min(1, Math.max(0, air.wake - 0.2) * 2.2);
    // Le rouleau : en haut l'air part avec le vent, en bas il revient vers le relief.
    roll += (inRotor - roll) * 0.2;
    turn += 0.52 * roll;
    const radius = roll * Math.min(28, Math.max(6, (y - heightAt(x, z)) * 0.5));
    const ex = h > 0.01 ? air.wx / h : 1, ez = h > 0.01 ? air.wz / h : 0;
    const px = x + ex * radius * Math.sin(turn), pz = z + ez * radius * Math.sin(turn);
    yield { x: px, y: Math.max(heightAt(px, pz) + 1.5, y + radius * (Math.cos(turn) - 1) * 0.8), z: pz, t, color: airColor(air.lift, air.wake) };
    const lift = air.lift * (1 - roll), speed = Math.hypot(h, lift);
    if (speed < 0.15) return;
    const d = 22 - 14 * roll;
    x += air.wx / speed * d; z += air.wz / speed * d; y += lift / speed * d;
    y = Math.max(y, heightAt(x, z) + 4);
    t += d / Math.max(speed, 2.5 * roll);
  }
}

const VERTEX = `
  attribute vec3 aNext; attribute vec4 aInfo; attribute vec3 aColor;   // côté, temps, place sur le filet, naissance
  varying vec4 vInfo; varying vec3 vTint; varying float vDist;
  #include <fog_pars_vertex>
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.), next = modelViewMatrix * vec4(aNext, 1.);
    vDist = length(mvPosition.xyz);
    vec3 side = cross(normalize(next.xyz - mvPosition.xyz + vec3(0., 0., 1e-4)), normalize(mvPosition.xyz));
    mvPosition.xyz += normalize(side + vec3(1e-5)) * aInfo.x * max(.22, vDist * .0021) * (1. + clamp(aColor.r - aColor.g, 0., 1.));   // rotors plus épais
    gl_Position = projectionMatrix * mvPosition;
    vInfo = aInfo; vTint = aColor;
    #include <fog_vertex>
  }`;
const FRAGMENT = `
  uniform float uTime, uLife;
  varying vec4 vInfo; varying vec3 vTint; varying float vDist;
  #include <fog_pars_fragment>
  void main() {
    float age = uTime - vInfo.w;
    float puff = fract((vInfo.y - uTime) / 13.);                       // bouffées qui avancent à la vitesse de l'air
    float a = .34 + .66 * smoothstep(.45, 1., puff) * smoothstep(1., .97, puff);
    a *= smoothstep(0., .08, vInfo.z) * smoothstep(1., .85, vInfo.z);
    a *= smoothstep(0., 1.5, age) * smoothstep(uLife, uLife - 2.5, age);
    a *= smoothstep(8., 30., vDist) * smoothstep(1500., 900., vDist) * (1. - vInfo.x * vInfo.x * .55);
    gl_FragColor = vec4(pow(vTint, vec3(.8)), a);
  }`;

const LIFE = 20;

export class AirView {
  constructor(scene, lines, points) {
    this.lines = lines; this.points = points;
    this.on = false;
    const count = lines * points * 2, index = [];
    for (let l = 0; l < lines; l++) for (let i = 0; i < points - 1; i++) {
      const a = (l * points + i) * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = this.geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['aNext', 3], ['aInfo', 4], ['aColor', 3]]) {
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    g.setIndex(index);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      uniforms: { uTime: shared.uTime, uLife: { value: LIFE }, ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog) },
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);

    const texture = () => {
      const t = new THREE.DataTexture(new Uint8Array(MAP * MAP * 4), MAP, MAP);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      return t;
    };
    this.maps = [texture(), texture()];
    this.reset();
  }

  /** Oublie tout : nouveau site ou nouveau vent. */
  reset() {
    this.dead = new Array(this.lines).fill(-1e9);    // heure de fin de chaque filet
    this.where = new Array(this.lines).fill(null);
    this.geometry.attributes.aInfo.array.fill(0);
    this.geometry.attributes.position.array.fill(0);
    this.geometry.attributes.aNext.array.fill(0);
    for (const a of Object.values(this.geometry.attributes)) { a.clearUpdateRanges(); a.needsUpdate = true; }
    this.fresh = this.whole = true;                   // tout renvoyer à la carte graphique
    this.job = null; this.scan = null; this.map = null; this.rotors = [];
    shared.uAirBox.value.z = 0;
  }

  show(on) {
    this.on = on;
    this.mesh.visible = on;
    shared.uAirBox.value.z = on && this.map ? MAP * STEP : 0;
  }

  /** Choisit un départ : souvent dans ou juste avant un rotor, sinon autour du pilote. */
  seed(pilot, weather, heightAt) {
    const a = weather.windFrom * Math.PI / 180, ex = -Math.sin(a), ez = Math.cos(a);
    const rnd = (lo, hi) => lo + Math.random() * (hi - lo);
    let x, z, up = 4 + 230 * Math.random() ** 2;
    const near = this.rotors.length && Math.random() < 0.45 ? this.rotors[Math.floor(Math.random() * this.rotors.length)] : null;
    if (near) {
      const back = rnd(0, 160);
      x = near.x - ex * back + rnd(-STEP, STEP); z = near.z - ez * back + rnd(-STEP, STEP);
      up = rnd(25, 100);
    } else {
      const along = rnd(-420, 200), across = rnd(-420, 420);
      x = pilot.x + Math.sin(pilot.heading) * 200 + ex * along - ez * across;
      z = pilot.z - Math.cos(pilot.heading) * 200 + ez * along + ex * across;
    }
    const ground = heightAt(x, z), high = pilot.y - ground;
    if (!near && high > 150 && Math.random() < 0.5) up = Math.max(5, high + rnd(-90, 60));
    return [x, ground + up, z];
  }

  write(slot, list, now) {
    const { position, aNext, aInfo, aColor } = this.geometry.attributes, n = this.points, first = slot * n * 2;
    for (let i = 0; i < n; i++) {
      const p = list[Math.min(i, list.length - 1)], q = list[Math.min(i + 1, list.length - 1)];
      const before = list[Math.max(0, Math.min(i, list.length - 1) - 1)];
      for (const s of [0, 1]) {
        const k = first + i * 2 + s;
        position.setXYZ(k, p.x, p.y, p.z);
        if (q !== p) aNext.setXYZ(k, q.x, q.y, q.z);
        else aNext.setXYZ(k, 2 * p.x - before.x, 2 * p.y - before.y, 2 * p.z - before.z);
        aInfo.setXYZW(k, s * 2 - 1, p.t, Math.min(1, i / (list.length - 1)), now);
        aColor.setXYZ(k, ...p.color);
      }
    }
    for (const a of [position, aNext, aInfo, aColor]) {
      if (!this.whole) a.addUpdateRange(first * a.itemSize, n * 2 * a.itemSize);
      a.needsUpdate = true;
    }
    this.dead[slot] = now + LIFE;
    this.where[slot] = list[list.length >> 1];
  }

  /** Case suivante de la carte au sol ; true quand elle est finie. */
  scanStep(weather, heightAt) {
    const s = this.scan, i = s.k % MAP, j = Math.floor(s.k / MAP), x = s.x + (i + 0.5) * STEP, z = s.z + (j + 0.5) * STEP;
    const air = meanAir(x, heightAt(x, z) + MAP_HEIGHT, z, weather, heightAt), d = s.texture.image.data, q = s.k * 4;
    d[q] = 255 * Math.min(1, Math.max(0, air.wake - 0.12) * 1.6);
    d[q + 1] = 255 * Math.min(1, Math.max(0, air.lift - 0.35) / 2);
    d[q + 2] = 255 * Math.min(1, Math.max(0, -air.lift - 0.35) / 2);
    d[q + 3] = 255;
    if (air.wake > 0.35) s.rotors.push({ x, z });
    return ++s.k >= MAP * MAP;
  }

  update(pilot, weather, heightAt) {
    const wind = `${weather.windFrom.toFixed(0)},${weather.windSpeed.toFixed(1)}`;
    if (wind !== this.wind) { this.wind = wind; this.reset(); }
    if (!this.on) return;
    const now = shared.uTime.value, end = performance.now() + 2.5;      // au plus 2,5 ms par image
    this.whole = this.fresh; this.fresh = false;
    const cx = pilot.x + Math.sin(pilot.heading) * 250, cz = pilot.z - Math.cos(pilot.heading) * 250;
    if (!this.scan && (!this.map || Math.hypot(cx - this.map.cx, cz - this.map.cz) > 300 || now > this.map.until)) {
      const x = Math.round(cx / STEP - MAP / 2) * STEP, z = Math.round(cz / STEP - MAP / 2) * STEP;
      this.scan = { k: 0, x, z, cx, cz, rotors: [], texture: this.maps.find(t => t !== this.map?.texture) };
    }
    let lineTurn = true;
    do {
      if (this.scan && (!lineTurn || !this.map)) {                       // la carte d'abord : elle repère les rotors
        for (let n = 0; n < 4 && this.scan; n++) if (this.scanStep(weather, heightAt)) {
          const s = this.scan;
          s.texture.needsUpdate = true;
          s.until = now + 25;                                           // relue parfois : le relief s'affine
          this.map = s; this.rotors = s.rotors; this.scan = null;
          shared.uAir.value = s.texture;
          shared.uAirBox.value.set(s.x, s.z, MAP * STEP);
        }
      } else {
        if (!this.job) {
          let slot = -1;
          for (let i = 0; i < this.lines && slot < 0; i++) {
            const p = this.where[i];
            if (now > this.dead[i] || (p && Math.hypot(p.x - pilot.x, p.z - pilot.z) > 1500)) slot = i;
          }
          if (slot < 0) { if (!this.scan) break; lineTurn = false; continue; }
          this.job = { slot, list: [], path: streamline(...this.seed(pilot, weather, heightAt), this.points, weather, heightAt) };
        }
        for (let n = 0; n < 4 && this.job; n++) {
          const { value, done } = this.job.path.next();
          if (!done) this.job.list.push(value);
          else {
            if (this.job.list.length > 5) this.write(this.job.slot, this.job.list, now); else this.dead[this.job.slot] = now + 1;
            this.job = null;
          }
        }
      }
      lineTurn = !lineTurn;
    } while (performance.now() < end);
  }

  dispose() {
    this.show(false);
    this.mesh.removeFromParent(); this.geometry.dispose(); this.mesh.material.dispose();
    this.maps.forEach(t => t.dispose());
  }
}
