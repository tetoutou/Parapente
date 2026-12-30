// Lumière commune à toute la scène : soleil, brume, ciel, nuages, et habillage du relief.
import * as THREE from './three.module.js';

/** Direction du soleil : après-midi, au sud-ouest, comme les ombres des photos aériennes. */
export const SUN = new THREE.Vector3(-0.5, 0.68, 0.54).normalize();
const sunGLSL = `vec3(${SUN.toArray().map(v => v.toFixed(5)).join()})`;

// Couleurs en espace d'affichage : la brume et le fond du ciel sont les mêmes, l'horizon se fond.
const SKY = `
  const vec3 SUN = ${sunGLSL};
  vec3 hazeColor(vec3 d){
    float s = max(dot(d, SUN), 0.);
    return mix(vec3(.66,.77,.89), vec3(1.,.93,.80), .55*pow(s, 5.));
  }
  vec3 skyColor(vec3 d){
    float y = max(d.y, 0.);
    vec3 c = mix(hazeColor(d), vec3(.25,.50,.82), smoothstep(0., .32, y));
    c = mix(c, vec3(.10,.29,.62), smoothstep(.2, 1., y));
    float s = max(dot(d, SUN), 0.);
    return c + vec3(1.,.88,.66) * (.16*pow(s, 8.) + .30*pow(s, 90.));
  }`;

// Brume plus dense près du sol et dorée face au soleil : remplace le brouillard de three.js partout.
THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vHaze;\n#endif';
THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vHaze = transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif';
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor; varying vec3 vHaze; uniform float fogDensity;${SKY}
#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  { float len = max(length(vHaze), .001), dy = vHaze.y / 2200.;
    float mean = abs(dy) < .001 ? 1. : (1. - exp(-dy)) / dy;
    float depth = len * fogDensity * exp(-max(cameraPosition.y, 0.) / 2200.) * mean;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(vHaze / len), 1. - exp(-depth * vec3(.82, 1., 1.22))); }
#endif`;

/** fine : tous les détails du sol. Sinon, version allégée pour les téléphones. */
export const quality = { fine: true };

/** Valeurs partagées par les matériaux, mises à jour à chaque image. */
export const shared = {
  uTime: { value: 0 },
  uWing: { value: new THREE.Vector4(0, -1e5, 0, 0) },     // centre de la voile, force de l'ombre
  uAxis: { value: new THREE.Vector2(1, 0) },              // direction de l'envergure
  uPilot: { value: new THREE.Vector3(0, -1e5, 0) },
  uDrift: { value: new THREE.Vector2() },                 // déplacement des ombres de nuages
  uCover: { value: 0 },
  uNoise: { value: null },
  uAir: { value: null },                                  // vue « Air » : rotor, montée, descente au sol
  uAirBox: { value: new THREE.Vector3() },                // coin et taille ; taille 0 : masquée
};

/** Texture de bruit qui se répète. R : grain fin, G : touffes, B : grandes taches. */
function noiseTexture() {
  const S = 256, data = new Uint8Array(S * S * 4);
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const layer = (cells, octaves) => {
    const out = new Float32Array(S * S);
    let amp = 1, total = 0;
    for (let o = 0; o < octaves; o++, cells *= 2, amp *= 0.55) {
      const grid = Float32Array.from({ length: cells * cells }, rand), q = cells / S;
      total += amp;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const fx = x * q, fy = y * q, i = fx | 0, j = fy | 0;
        let a = fx - i, b = fy - j;
        a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
        const g = (u, v) => grid[(v % cells) * cells + (u % cells)];
        out[y * S + x] += amp * ((g(i, j) * (1 - a) + g(i + 1, j) * a) * (1 - b) + (g(i, j + 1) * (1 - a) + g(i + 1, j + 1) * a) * b);
      }
    }
    return out.map(v => v / total);
  };
  const R = layer(32, 3), G = layer(8, 5), B = layer(4, 5);
  for (let i = 0; i < S * S; i++) {
    data[i * 4] = R[i] * 255; data[i * 4 + 1] = G[i] * 255; data[i * 4 + 2] = B[i] * 255; data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
shared.uNoise.value = noiseTexture();

export function createSky() {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(150000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, fog: false, depthWrite: false, uniforms: { uNoise: shared.uNoise, uTime: shared.uTime },
    vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d; uniform sampler2D uNoise; uniform float uTime;${SKY}
    void main(){
      vec3 v = normalize(d), c = skyColor(v);
      vec2 p = v.xz / (max(v.y, 0.) + .16);                     // cirrus étirés, très haut
      float n = texture2D(uNoise, p*vec2(.09,.21) + uTime*.00012).b * .65 + texture2D(uNoise, p*vec2(.31,.9)).g * .35;
      c = mix(c, vec3(1.,.985,.96), smoothstep(.50,.74,n) * smoothstep(.03,.3,v.y) * .5);
      c = mix(c, vec3(1.,.98,.92), smoothstep(.99965,.99985,dot(v, SUN)));
      c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453) - .5) / 255.;   // évite les bandes
      gl_FragColor = vec4(c, 1.);
    }`,
  }));
  return mesh;
}

/** Cumulus modelés : boules éclairées par le dessus, base plate et grise. */
export function cloudMaterials(count = 5) {
  const W = 256, H = 144;
  const noise = shared.uNoise.value.image.data;
  const at = (x, y, c) => noise[((y & 255) * 256 + (x & 255)) * 4 + c] / 255 - 0.5;
  let seed = 41;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, (_, variant) => {
    const balls = Array.from({ length: 15 }, () => {
      const u = rand() * 2 - 1, room = 1 - u * u;              // plus haut au milieu
      const r = 15 + rand() * 12 + 20 * room * rand();
      return { x: W / 2 + u * (W / 2 - 44), y: H - 16 - r * 0.55 - rand() * room * 42, r };
    });
    const z = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = x + at(x * 2, y * 2 + variant * 40, 1) * 40, py = y + at(x * 2 + 90, y * 2, 1) * 34;
      let h = 0, sum = 0;
      for (const b of balls) {
        const q = b.r * b.r - (px - b.x) ** 2 - (py - b.y) ** 2;
        if (q > 0) { const v = Math.sqrt(q); sum += v ** 3; h = 1; }
      }
      z[y * W + x] = h && Math.cbrt(sum) + at(x * 2, y * 2, 1) * 6;   // boules fondues entre elles
    }
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d'), img = g.createImageData(W, H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x, h = z[i];
      const nx = (z[i - 1] - z[i + 1]) / 2, ny = (z[i - W] - z[i + W]) / 2, l = Math.hypot(nx, ny, 2.2);
      const lit = Math.max(0, (-nx * 0.35 - ny * 0.7 + 2.2 * 0.62) / l);
      const base = Math.min(1, Math.max(0, (H - 14 - y) / 60));
      const s = Math.min(1, (0.68 + 0.36 * lit) * (0.8 + 0.24 * base));
      img.data[i * 4] = 255 * Math.min(1, s * 1.02);
      img.data[i * 4 + 1] = 255 * Math.min(1, s * 0.99 + 0.015);
      img.data[i * 4 + 2] = 255 * Math.min(1, s * 0.93 + 0.075);
      const edge = Math.min(1, Math.max(0, h) / 26), floor = Math.min(1, Math.max(0, (H - 13 - y) / 9));
      img.data[i * 4 + 3] = 255 * edge * edge * (3 - 2 * edge) * floor;
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.SpriteMaterial({ map: tex, depthWrite: false, opacity: 0.96 });
  });
}

export const WING_SHADE = `
  float wingShade(vec3 p) {
    vec3 up = p + SUN * ((uWing.y - p.y) / SUN.y);
    float h = max(uWing.y - p.y, 0.), soft = .12 + h * .009;
    vec2 r = up.xz - uWing.xz;
    float a = dot(r, uAxis), b = dot(r, vec2(-uAxis.y, uAxis.x)), e = length(vec2(a / 5.4, b / 1.35));
    return 1. - uWing.w * exp(-h / 220.) * (1. - smoothstep(1. - min(soft, .9), 1. + soft, e));
  }`;
export const SUN_LINE = `const vec3 SUN = ${sunGLSL};`;

const TERRAIN_FRAGMENT = `
  { vec3 c = pow(diffuseColor.rgb, vec3(.86)) * 1.04;
    vec3 n = normalize(vNor), toEye = cameraPosition - vPos;
    float dist = length(toEye);
    c = max(mix(vec3(dot(c, vec3(.3,.59,.11))), c, 1.16), 0.);
    float green = smoothstep(-.01, .05, c.g - max(c.r * .97, c.b));

    // Eau : plate, et plus bleue que rouge sur la photo.
    float water = smoothstep(.9975, .9996, n.y);
    #ifdef USE_MAP
    if (water > 0.) {                      // couleur moyenne : une forêt sombre n'est pas un lac
      vec3 m = texture2D(map, vMapUv, 4.).rgb;
      water *= smoothstep(1.45, 2.2, m.b / max(m.r, .004)) * smoothstep(.80, .95, m.b / max(m.g, .004));
    }
    #else
    water = 0.;
    #endif

    // Grain du sol : il prend le relais de la photo quand on s'approche.
    vec2 uv = vPos.xz + vPos.y * vec2(.55, .45);
    float near = 1. - smoothstep(30., 240., dist), mid = 1. - smoothstep(250., 2600., dist);
    float f2 = texture2D(uNoise, uv / 23.).g - .5, f3 = 0.;
    #ifdef FINE
    f3 = texture2D(uNoise, uv.yx / 170.).g - .5;
    #endif
    float grain = f2 * .55 * mid + f3 * .35;
    if (near > 0.) {
      float f1 = texture2D(uNoise, uv / 5.).r, f0 = 0.;
      #ifdef FINE
      f0 = texture2D(uNoise, uv.yx / 1.7).r - .5;
      #endif
      float bump = f1 - texture2D(uNoise, uv / 5. + SUN.xz * .006).r;
      grain += near * ((f1 - .5) * .8 + bump * 2.2 + f0 * .9 * (1. - smoothstep(10., 70., dist)));
    }
    c *= 1. + grain * mix(.45, 1., green) * (1. - water);
    c = mix(c, c * vec3(1.16, 1.03, .72), green * mid * smoothstep(-.02, .2, f2 + f3) * .55);

    // Soleil et ombres : pentes, nuages, voile et pilote.
    float sun = max(dot(n, SUN), 0.) / SUN.y;
    float cloud = 0.;
    if (uCover > 0.) {
      #ifdef FINE
      cloud = smoothstep(.50, .66, texture2D(uNoise, (vPos.xz - uDrift) / 9000.).b * .75 + texture2D(uNoise, (vPos.xz - uDrift) / 2300.).g * .25);
      #else
      cloud = smoothstep(.50, .66, texture2D(uNoise, (vPos.xz - uDrift) / 9000.).b);
      #endif
    }
    float shade = 1. - .62 * uCover * cloud;
    if (uWing.w > 0. && dist < 900.) shade *= wingShade(vPos);
    float body = 1.;
    if (dist < 160.) for (int i = 0; i < 4; i++) {
      vec3 q = uPilot + vec3(0., float(i) * .42 - .85, 0.) - vPos;
      if (dot(q, SUN) > -.2) body = min(body, smoothstep(.16, .42 + max(q.y, 0.) * .012, length(cross(SUN, q))));
    }
    shade *= mix(.42, 1., body);
    float light = .40 + .60 * min(sun, 1.45) * shade;
    c *= mix(vec3(.80, .93, 1.16), vec3(1.07, 1., .91), clamp(light, 0., 1.)) * light;

    if (water > .001) {
      vec3 v = toEye / dist;
      vec2 w = vPos.xz;
      float t = uTime;
      vec2 s = texture2D(uNoise, w / 31. + t * vec2(.011, .007)).rg + texture2D(uNoise, w.yx / 13. - t * vec2(.014, .019)).rg
             + texture2D(uNoise, w / 290. + t * .0015).rg - 1.5;
      s *= 1. / (1. + dist / 900.);
      vec3 wn = normalize(vec3(s.x * .16, 1., s.y * .16));
      vec3 r = reflect(-v, wn); r.y = abs(r.y);
      float f = .03 + .8 * pow(1. - max(dot(v, wn), 0.), 5.);
      vec3 sky = pow(skyColor(r), vec3(2.2));
      vec3 sea = c * .82 * (1. + s.x * .22) + sky * min(f, .75) + vec3(1., .9, .7) * pow(max(dot(r, SUN), 0.), 220.) * 1.4 * shade;
      c = mix(c, sea, water);
    }
    if (uAirBox.z > 0.) {
      vec2 q = (vPos.xz - uAirBox.xy) / uAirBox.z, e = min(q, 1. - q);
      if (min(e.x, e.y) > 0.) {
        vec3 a = texture2D(uAir, q).rgb * smoothstep(0., .08, min(e.x, e.y));
        c = mix(c, vec3(.02, .55, .10), a.g * (1. - a.r) * .4);
        c = mix(c, vec3(.03, .16, .75), a.b * (1. - a.r) * .32);
        float hatch = smoothstep(.42, .5, abs(fract((vPos.x + vPos.z) / 26.) - .5) * 1.25);   // hachures : zone à éviter
        c = mix(c, vec3(.80, .03, .01), min(a.r * 1.5, 1.) * (.2 + .3 * hatch));
      }
    }
    diffuseColor.rgb = c; }
`;
/** Photo aérienne, éclairée et détaillée. Les sommets doivent être en coordonnées du monde. */
export function terrainMaterial(map) {
  const m = new THREE.MeshBasicMaterial({ map, color: map ? 0xffffff : 0x56704a });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPos, vNor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPos = position; vNor = normal;');
    // Les fonctions du ciel viennent de fog_pars_fragment : la scène a toujours de la brume.
    s.fragmentShader = s.fragmentShader.replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
      varying vec3 vPos, vNor; uniform sampler2D uNoise; uniform float uTime, uCover; uniform vec4 uWing;
      uniform vec2 uAxis, uDrift; uniform vec3 uPilot, uAirBox; uniform sampler2D uAir;${WING_SHADE}`).replace('#include <map_fragment>', '#include <map_fragment>\n' + TERRAIN_FRAGMENT);
  };
  if (quality.fine) m.defines = { FINE: '' };
  m.customProgramCacheKey = () => 'relief';
  return m;
}

/** Correction de la photo appliquée aussi à l'herbe et aux arbres, pour que tout s'accorde. */
export function photoColor(out, r, g, b, gain = 1) {
  out.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
  out.r = out.r ** 0.86 * 1.04 * gain; out.g = out.g ** 0.86 * 1.04 * gain; out.b = out.b ** 0.86 * 1.04 * gain;
  return out;
}
