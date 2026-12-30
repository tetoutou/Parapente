// Arbres : modèles avec branches et feuillage près de la caméra, images de ces mêmes modèles plus loin.
import * as THREE from './three.module.js';
import { SUN, shared, photoColor } from './atmosphere.js';

/** Espèces, dans l'ordre des modèles : épicéas, pin, feuillus, peuplier, buisson. */
export const KIND = { spruce: [0, 1, 2], pine: [3], leafy: [4, 5], poplar: [6], bush: [7] };
const KINDS = 8, AZ = 8, EL = 4, SIDE = 16;          // planche de 16 × 16 vues : 8 espèces, 8 côtés, 4 hauteurs
const TILT = 28 * Math.PI / 180;                      // écart entre deux hauteurs de vue
const HALF = 0.56;                                    // demi-taille d'une vue, pour un arbre de hauteur 1

const dice = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---------- Texture : branche d'épicéa, bouquet de feuilles, touffe de pin, écorce ----------
function foliageTexture() {
  const S = 256, c = document.createElement('canvas');
  c.width = S * 4; c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true }), rnd = dice(11);
  const shade = (l, warm = 0) => `rgb(${l * (0.92 + warm)},${l},${l * (0.80 - warm)})`;
  const line = (x, y, a, d, w, color) => {
    g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d); g.stroke();
  };
  g.lineCap = 'round';
  // Épicéa : l'axe va de gauche (tronc) à droite (pointe).
  const twig = (x, y, a, d) => {
    line(x, y, a, d, 3, shade(95, 0.08));
    for (let i = 0; i < d; i += 2.6) for (const s of [-1, 1]) {
      line(x + Math.cos(a) * i, y + Math.sin(a) * i, a + s * (0.75 + rnd() * 0.35), 8 + rnd() * 6, 2.2, shade(135 + rnd() * 100));
    }
  };
  for (let x = 4; x < 236; x += 13) for (const s of [-1, 1]) {
    const room = Math.min(1, (250 - x) / 150) * (0.72 + rnd() * 0.36);
    twig(x, S / 2, s * (0.85 + rnd() * 0.25), 128 * room * Math.min(1, 0.55 + x / 90));
  }
  twig(0, S / 2, 0, 244);
  // Feuilles : du fond sombre vers le dessus clair.
  for (let i = 0; i < 300; i++) {
    const a = rnd() * 6.283, r = Math.sqrt(rnd()) * (82 + 34 * Math.sin(a * 5 + 1)), k = i / 300;
    g.save();
    g.translate(S * 1.5 + Math.cos(a) * r, S / 2 + Math.sin(a) * r);
    g.rotate(rnd() * 6.283);
    g.fillStyle = shade(95 + 105 * k + rnd() * 50, rnd() * 0.07);
    g.beginPath(); g.ellipse(0, 0, 9 + rnd() * 4, 4.5 + rnd() * 2.5, 0, 0, 6.283); g.fill();
    g.restore();
  }
  // Pin : aiguilles en étoile.
  for (let i = 0; i < 46; i++) {
    const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 88, x = S * 2.5 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r;
    for (let j = 0; j < 26; j++) line(x, y, rnd() * 6.283, 16 + rnd() * 16, 1.9, shade(105 + 80 * i / 46 + rnd() * 60));
  }
  // Écorce.
  for (let x = 0; x < S; x += 2) { g.fillStyle = shade(120 + rnd() * 90, 0.05); g.fillRect(S * 3 + x, 0, 2.5, S); }

  const px = g.getImageData(0, 0, c.width, S).data, data = new Uint8Array(px.length);
  data.set(px);
  // Sous les zones vides, une couleur de feuillage : pas de liseré noir au loin.
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] < 90) { data[i] = 140; data[i + 1] = 152; data[i + 2] = 120; }
  const t = new THREE.DataTexture(data, c.width, S);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// ---------- Modèles, hauteur 1, pied à l'origine ----------
class Model {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.index = []; }
  point(p, n, u, v, cell, tone) {
    this.pos.push(p.x, Math.max(-0.04, p.y), p.z); this.nor.push(n.x, n.y, n.z);
    this.uv.push((cell + 0.01 + u * 0.98) / 4, 0.01 + v * 0.98); this.col.push(...tone);
    return this.pos.length / 3 - 1;
  }
  quad(a, b, c, d) { this.index.push(a, b, c, a, c, d); }
  /** Tronc ou branche en cône à 5 faces. */
  limb(from, to, r0, r1, tone = [0.40, 0.31, 0.24]) {
    const axis = to.clone().sub(from).normalize(), e = new THREE.Vector3(0.3, 0.1, 1).cross(axis).normalize(), f = axis.clone().cross(e);
    const ring = (at, r, v) => Array.from({ length: 6 }, (_, i) => {
      const n = e.clone().multiplyScalar(Math.cos(i * 1.2566)).addScaledVector(f, Math.sin(i * 1.2566));
      return this.point(at.clone().addScaledVector(n, r), n, i / 5, v, 3, tone);
    });
    const a = ring(from, r0, 0), b = ring(to, r1, 1);
    for (let i = 0; i < 5; i++) this.quad(a[i], a[i + 1], b[i + 1], b[i]);
  }
  /** Carte de feuillage centrée en p, tournée vers dir. */
  card(p, dir, size, spin, cell, normal, tone) {
    const e = new THREE.Vector3(0, 1, 0.02).cross(dir).normalize(), f = dir.clone().cross(e);
    const at = (a, b) => p.clone().addScaledVector(e, size * (a * Math.cos(spin) - b * Math.sin(spin))).addScaledVector(f, size * (a * Math.sin(spin) + b * Math.cos(spin)));
    this.quad(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => this.point(at(a, b), normal, (a + 1) / 2, (b + 1) / 2, cell, tone)));
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    for (const [name, list, n] of [['position', this.pos, 3], ['normal', this.nor, 3], ['uv', this.uv, 2], ['color', this.col, 3]]) {
      g.setAttribute(name, new THREE.Float32BufferAttribute(list, n));
    }
    g.setIndex(this.index);
    return g;
  }
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const green = (k, warm = 0) => [k * (1 + warm), k, k * (1 - warm)];

function spruce(seed, width, whorls, droop) {
  const m = new Model(), rnd = dice(seed);
  m.limb(V(0, -0.03, 0), V(0, 0.97, 0), 0.017, 0.003);
  for (let w = 0; w < whorls; w++) {
    const k = w / (whorls - 1), y = 0.13 + 0.8 * k ** 0.92, count = k > 0.8 ? 4 : 6;
    for (let b = 0; b < count; b++) {
      const a = w * 2.4 + (b + rnd() * 0.45) / count * 6.283, out = V(Math.cos(a), 0, Math.sin(a)), across = V(-out.z, 0, out.x);
      const d = (width * (1 - k) ** 0.8 + 0.036) * (0.78 + rnd() * 0.4), fall = d * (droop - 0.35 * k + (rnd() - 0.5) * 0.2);
      const root = V(0, y + rnd() * 0.02, 0), tip = root.clone().addScaledVector(out, d).add(V(0, -fall, 0));
      const half = d * 0.42 + 0.016, sag = half * (0.8 + 0.5 * k);
      // Branche pliée comme un toit : visible de côté comme d'en haut.
      for (const s of [-1, 1]) {
        const n = out.clone().multiplyScalar(0.75).addScaledVector(across, s * 0.45).add(V(0, 0.55, 0)).normalize();
        const inner = green(0.34 + 0.18 * k), outer = green(0.80 + 0.18 * k), under = green(0.55 + 0.2 * k);
        const p = [m.point(root, n, 0, 0.5, 0, inner), m.point(tip, n, 1, 0.5, 0, outer),
          m.point(tip.clone().addScaledVector(across, s * half).add(V(0, -sag, 0)), n, 1, 0.5 + s * 0.5, 0, outer),
          m.point(root.clone().addScaledVector(across, s * half).add(V(0, -sag, 0)), n, 0, 0.5 + s * 0.5, 0, under)];
        m.quad(...p);
      }
    }
  }
  for (const a of [0, 1.57]) m.card(V(0, 0.955, 0), V(Math.cos(a), 0, Math.sin(a)), 0.035, 1.57, 0, V(0, 1, 0), green(0.95));
  return m.geometry();
}

/** Houppier fait de boules de feuillage portées par des branches. */
function crown(seed, { balls, cards, size, cell, trunk, thick, warm = 0, flat = 0 }) {
  const m = new Model(), rnd = dice(seed);
  const low = Math.min(...balls.map(b => b[1] - b[3])), high = Math.max(...balls.map(b => b[1] + b[3]));
  const mid = balls.reduce((s, b) => s.add(V(b[0], b[1], b[2])), V(0, 0, 0)).divideScalar(balls.length);
  if (trunk) {
    const top = V(mid.x * 0.6, trunk, mid.z * 0.6);
    m.limb(V(0, -0.03, 0), top, thick, thick * 0.55);
    for (const [x, y, z] of balls) m.limb(top.clone().multiplyScalar(0.92), V(x, y, z), thick * 0.45, thick * 0.12);
  }
  const mass = balls.reduce((s, b) => s + b[3] ** 2, 0);
  for (const [x, y, z, r] of balls) {
    const count = Math.round(cards * r * r / mass);
    for (let i = 0; i < count; i++) {
      // Points répartis régulièrement sur la boule.
      const h = 1 - 2 * (i + 0.5) / count, a = i * 2.39996 + seed, s = Math.sqrt(1 - h * h);
      const n = V(Math.cos(a) * s, h, Math.sin(a) * s), depth = 0.62 + rnd() * 0.36;
      const p = V(x + n.x * r * depth, y + n.y * r * depth * (1 - flat), z + n.z * r * depth);
      const face = n.clone().add(V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.3)).normalize();
      const out = p.clone().sub(mid).normalize().multiplyScalar(0.7).add(n).normalize();
      const up = (p.y - low) / (high - low), away = Math.min(1, p.distanceTo(mid) / 0.34);
      m.card(p, face, size * (0.8 + rnd() * 0.45), rnd() * 6.283, cell, out, green((0.34 + 0.36 * up + 0.28 * away) * (0.88 + rnd() * 0.24), warm));
    }
  }
  return m.geometry();
}

export const treeModels = () => [
  spruce(3, 0.19, 18, 0.55), spruce(17, 0.235, 17, 0.66), spruce(29, 0.155, 20, 0.5),
  crown(5, { balls: [[0.02, 0.86, 0, 0.13], [0.16, 0.74, 0.05, 0.12], [-0.14, 0.77, 0.09, 0.13], [-0.03, 0.72, -0.17, 0.12], [0.10, 0.62, -0.10, 0.09]],
    cards: 78, size: 0.085, cell: 2, trunk: 0.66, thick: 0.022, flat: 0.35 }),
  crown(7, { balls: [[0, 0.76, 0, 0.22], [0.21, 0.56, 0.08, 0.20], [-0.18, 0.58, 0.14, 0.20], [-0.06, 0.55, -0.22, 0.20], [0.08, 0.40, 0.19, 0.15], [-0.22, 0.40, -0.06, 0.14]],
    cards: 150, size: 0.088, cell: 1, trunk: 0.42, thick: 0.030, warm: 0.03 }),
  crown(13, { balls: [[0.04, 0.80, -0.02, 0.18], [0.14, 0.62, 0.12, 0.19], [-0.17, 0.65, 0.02, 0.19], [0.06, 0.48, -0.19, 0.18], [-0.10, 0.42, 0.18, 0.16], [0.24, 0.45, -0.04, 0.13]],
    cards: 146, size: 0.086, cell: 1, trunk: 0.44, thick: 0.026, warm: -0.02 }),
  crown(19, { balls: [[0, 0.88, 0, 0.09], [0.02, 0.72, 0.02, 0.115], [-0.02, 0.55, -0.01, 0.13], [0.02, 0.38, 0, 0.12], [0, 0.24, 0.02, 0.09]],
    cards: 96, size: 0.066, cell: 1, trunk: 0.5, thick: 0.020 }),
  crown(23, { balls: [[0.07, 0.48, 0.04, 0.30], [-0.17, 0.36, 0.09, 0.24], [0.02, 0.34, -0.18, 0.24], [0.20, 0.28, -0.08, 0.19]],
    cards: 90, size: 0.105, cell: 1, trunk: 0, thick: 0, warm: 0.02 }),
];

/**
 * Le point (x, y, z) est-il dans le houppier d'un arbre ? tree : pied x, y, z et hauteur ; wide : largeur relative.
 * Les buissons n'accrochent pas.
 */
export function inCrown(x, y, z, [tx, ty, tz, h], kind, wide = 1) {
  if (kind === KIND.bush[0]) return false;
  const k = (y - ty) / h;
  if (k > 0.98 || k < 0.05) return false;
  let r;
  if (KIND.spruce.includes(kind)) r = 0.2 * (1 - k) + 0.02;
  else if (kind === KIND.poplar[0]) r = k > 0.15 ? 0.11 : 0;
  else if (kind === KIND.pine[0]) r = k > 0.6 ? 0.24 : 0.02;
  else r = k > 0.3 ? 0.36 * Math.sqrt(Math.max(0, 1 - ((k - 0.62) / 0.36) ** 2)) : 0.03;
  return Math.hypot(x - tx, z - tz) < r * h * wide;
}

/** Ombre des nuages au pied de l'arbre, comme au sol. */
const CLOUD = `
  uniform sampler2D uNoise; uniform vec2 uDrift; uniform float uCover, uTime, uNear, uSparse, uEdge;
  float cloudShade(vec2 p) { return uCover > 0. ? 1. - .45 * uCover * smoothstep(.50, .66, textureLod(uNoise, (p - uDrift) / 9000., 2.).b) : 1.; }`;
const DITHER = 'float dither() { return fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711056, .00583715)))); }';
const FADE = 14;           // épaisseur de la zone où l'image laisse place au modèle, en mètres

export class Forest {
  constructor(renderer) {
    this.uniforms = {
      uNoise: shared.uNoise, uDrift: shared.uDrift, uCover: shared.uCover, uTime: shared.uTime,
      uNear: { value: 0 }, uSparse: { value: 1000 }, uEdge: { value: 2000 }, uViews: { value: null },
    };
    this.models = treeModels();
    this.leaves = foliageTexture();
    this.uniforms.uViews.value = this.photograph(renderer);
    this.far = this.farMaterial();
    this.close = this.closeMaterial();
    this.quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    this.meshes = [];
  }

  foliage() {
    const m = new THREE.MeshLambertMaterial({ map: this.leaves, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.42 });
    m.onBeforeCompile = s => {
      // Feuillage éclairé selon la forme de l'arbre, pas selon l'orientation de chaque carte.
      s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    };
    return m;
  }

  /** Photographie chaque modèle sous tous les angles, avec le soleil du jeu. */
  photograph(renderer) {
    const cell = 128, target = new THREE.WebGLRenderTarget(SIDE * cell, SIDE * cell, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight(0xfff0d8, 2.4), material = this.foliage();
    sun.position.copy(SUN);
    scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x4a5a35, 1.5), sun);
    const camera = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0.1, 4), meshes = this.models.map(g => new THREE.Mesh(g, material));
    const before = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    target.scissorTest = true;
    target.texture.generateMipmaps = false;
    meshes.forEach((mesh, k) => {
      scene.add(mesh);
      for (let e = 0; e < EL; e++) for (let a = 0; a < AZ; a++) {
        const x = (a + AZ * (k % 2)) * cell, y = ((k >> 1) * EL + e) * cell, az = a / AZ * 2 * Math.PI, el = e * TILT;
        target.viewport.set(x, y, cell, cell); target.scissor.set(x, y, cell, cell);
        renderer.setRenderTarget(target);
        renderer.clear();
        if (k === KINDS - 1 && e === EL - 1 && a === AZ - 1) target.texture.generateMipmaps = true;     // une seule fois, à la fin
        camera.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(2).add(V(0, 0.5, 0));
        camera.lookAt(0, 0.5, 0);
        renderer.render(scene, camera);
      }
      scene.remove(mesh);
    });
    renderer.setRenderTarget(before.target);
    renderer.setClearColor(before.color, before.alpha);
    renderer.autoClear = before.auto;
    material.dispose();
    target.texture.anisotropy = 2;
    return target.texture;
  }

  /** Arbre lointain : une image tournée vers la caméra, choisie selon l'angle de vue. */
  farMaterial() {
    return new THREE.ShaderMaterial({
      fog: true, alphaToCoverage: true,
      uniforms: { ...this.uniforms, ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog) },
      vertexShader: `
        attribute vec4 aTree, aTint;                 // pied et hauteur ; couleur, puis espèce + 16 si secondaire + hasard
        varying vec4 vUv; varying vec4 vTone; varying float vMix;
        #include <fog_pars_vertex>
        ${CLOUD}
        void main() {
          float code = floor(aTint.w), luck = fract(aTint.w), extra = step(15.5, code), kind = code - 16. * extra;
          vec3 middle = aTree.xyz + vec3(0., aTree.w * .5, 0.), toEye = cameraPosition - middle;
          float dist = length(toEye), size = aTree.w * ${HALF};
          vec3 dir = toEye / dist, right = normalize(vec3(dir.z, 0., -dir.x) + vec3(1e-5, 0., 0.)), up = cross(dir, right);
          size *= mix(1., smoothstep(uSparse, uSparse * .72, dist), extra) * smoothstep(uEdge, uEdge * .85, dist);
          if (dist < uNear - ${FADE}.) size = 0.;
          float wide = .88 + .28 * luck;
          vec4 mvPosition = viewMatrix * vec4(middle + (right * position.x * wide + up * position.y) * size, 1.);
          gl_Position = projectionMatrix * mvPosition;
          float az = mod(floor(atan(dir.x, dir.z) / 6.2831853 * ${AZ}. + .5 + (luck - .5) * .5), ${AZ}.);
          float el = clamp(asin(clamp(dir.y, 0., 1.)) / ${TILT.toFixed(5)}, 0., ${EL - 1}.), low = min(floor(el), ${EL - 2}.);
          vec2 at = vec2(az + ${AZ}. * mod(kind, 2.), floor(kind * .5) * ${EL}. + low) + position.xy * .49 + .5;
          vUv = vec4(at, at + vec2(0., 1.)) / ${SIDE}.;
          vMix = smoothstep(.2, .8, el - low);
          vTone = vec4(aTint.rgb * cloudShade(aTree.xz), smoothstep(uNear - ${FADE}., uNear, dist));
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D uViews; varying vec4 vUv; varying vec4 vTone; varying float vMix;
        #include <common>
        #include <fog_pars_fragment>
        ${DITHER}
        void main() {
          vec4 s = mix(texture2D(uViews, vUv.xy), texture2D(uViews, vUv.zw), vMix);
          float a = clamp((s.a - .34) / max(fwidth(s.a), .08) + .5, 0., 1.);
          if (a < .1 || (vTone.w < 1. && dither() >= vTone.w)) discard;
          gl_FragColor = vec4(s.rgb / max(s.a, .05) * vTone.rgb, a);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }

  /** Arbre proche : le vrai modèle, qui bouge un peu dans le vent. */
  closeMaterial() {
    const m = this.foliage(), base = m.onBeforeCompile;
    m.onBeforeCompile = s => {
      base(s);
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying float vNear;${CLOUD}`)
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor *= cloudShade(instanceMatrix[3].xz);')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 root = instanceMatrix[3].xyz;
          float sway = sin(uTime * 1.3 + root.x * .13 + root.z * .09) + .5 * sin(uTime * 3.1 + root.x + position.y * 9.);
          transformed.xz += vec2(sway, sway * .6) * .009 * position.y * position.y;
          vNear = 1. - smoothstep(uNear - ${FADE}., uNear, distance(cameraPosition, root + vec3(0., length(instanceMatrix[1].xyz) * .5, 0.)));`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vNear;${DITHER}`)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (dither() < 1. - vNear) discard;');
    };
    m.customProgramCacheKey = () => 'arbre';
    return m;
  }

  /** Arbres d'une tuile. list : [x, y, z, hauteur, espèce, hasard, secondaire, r, v, b]. */
  tile(list) {
    const g = new THREE.InstancedBufferGeometry(), at = new Float32Array(list.length * 4), tint = new Float32Array(list.length * 4), c = new THREE.Color();
    const box = new THREE.Box3(), p = V(0, 0, 0);
    list.forEach(([x, y, z, h, kind, luck, extra, r, v, b], i) => {
      at.set([x, y, z, h], i * 4);
      photoColor(c, r, v, b, 2.9 + luck * 0.9);
      tint.set([c.r, c.g, c.b, kind + (extra ? 16 : 0) + Math.min(0.99, luck)], i * 4);
      box.expandByPoint(p.set(x, y, z));
    });
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aTree', new THREE.InstancedBufferAttribute(at, 4));
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 4));
    g.instanceCount = list.length;
    g.boundingSphere = box.expandByScalar(25).getBoundingSphere(new THREE.Sphere());
    return new THREE.Mesh(g, this.far);
  }

  /** Prépare les modèles proches pour une scène : au plus `most` arbres jusqu'à `reach` mètres. */
  attach(scene, reach, most) {
    this.meshes.forEach(m => { m.removeFromParent(); m.dispose(); });
    this.reach = reach; this.most = most;
    this.meshes = this.models.map(g => {
      const m = new THREE.InstancedMesh(g, this.close, most);
      m.setColorAt(0, new THREE.Color());
      m.count = 0;
      m.frustumCulled = false;
      scene.add(m);
      return m;
    });
  }

  /** Remplace les images par des modèles autour de la caméra. */
  update(terrain, camera, detail) {
    const { x, y, z } = camera.position, R = this.reach + 6, found = [];
    this.uniforms.uSparse.value = terrain.width(15) * detail;
    this.uniforms.uEdge.value = terrain.width(14) * detail;
    terrain.eachForest(x, z, R, g => {
      const t = g.attributes.aTree.array;
      for (let i = 0; i < t.length; i += 4) {
        const d = Math.hypot(t[i] - x, t[i + 1] + t[i + 3] / 2 - y, t[i + 2] - z);
        if (d < R) found.push([d, t, g.attributes.aTint.array, i]);
      }
    });
    let near = this.reach;
    if (found.length > this.most) { found.sort((a, b) => a[0] - b[0]); near = found[this.most][0]; found.length = this.most; }
    this.uniforms.uNear.value = near;
    const count = new Array(KINDS).fill(0), m = Forest.m, c = Forest.c;
    for (const [, t, tint, i] of found) {
      const code = tint[i + 3], kind = Math.floor(code) % 16, luck = code % 1, h = t[i + 3], wide = h * (0.88 + 0.28 * luck), k = count[kind]++;
      m.makeScale(wide, h, wide).setPosition(t[i], t[i + 1], t[i + 2]);
      this.meshes[kind].setMatrixAt(k, m);
      this.meshes[kind].setColorAt(k, c.setRGB(tint[i], tint[i + 1], tint[i + 2]));
    }
    this.meshes.forEach((mesh, k) => {
      mesh.count = count[k]; mesh.visible = count[k] > 0;
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    });
  }
}
Forest.m = new THREE.Matrix4(); Forest.c = new THREE.Color();
