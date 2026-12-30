// Herbe en volume autour du pilote, tant qu'il est près du sol.
import * as THREE from './three.module.js';
import { shared, photoColor, WING_SHADE, SUN_LINE } from './atmosphere.js';

const CEILING = 60;      // au-dessus, les brins ne se voient plus

function tuft() {
  const pos = [], col = [];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, r = 0.06 + 0.09 * (i % 4), x = Math.cos(a) * r, z = Math.sin(a) * r;
    const wx = -Math.sin(a) * 0.013, wz = Math.cos(a) * 0.013, h = 0.7 + 0.3 * ((i * 7) % 5) / 4;
    const lx = Math.cos(a) * (r + 0.07), lz = Math.sin(a) * (r + 0.07);
    pos.push(x - wx, 0, z - wz, x + wx, 0, z + wz, x + lx, h, z + lz);
    col.push(0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 1.22, 1.2, 1.05);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

export class Grass {
  constructor(scene, side, spacing) {
    this.n = side; this.gap = spacing;
    this.cells = new Array(side * side).fill('');
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const reach = (side * spacing / 2).toFixed(1);
    material.onBeforeCompile = s => {
      Object.assign(s.uniforms, { uTime: shared.uTime, uPilot: shared.uPilot, uLay: this.lay, uWing: shared.uWing, uAxis: shared.uAxis });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec3 uPilot; uniform vec4 uLay, uWing; uniform vec2 uAxis;' + SUN_LINE + WING_SHADE)
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor *= .45 + .55 * wingShade(instanceMatrix[3].xyz);')
        .replace('#include <begin_vertex>', `vec3 root = instanceMatrix[3].xyz;
          vec3 transformed = position * (1. - smoothstep(${reach} * .55, ${reach} * .98, distance(root.xz, uPilot.xz)));
          float blow = sin(uTime * 2.3 + root.x * .35 + root.z * .2) * .5 + sin(uTime * 5.1 + root.x * 1.7) * .2;
          transformed.xz += position.y * vec2(blow, blow * .6) * .22;
          transformed.y *= 1. - uLay.w * .85 * (1. - smoothstep(5.5, 7.5, distance(root.xz, uLay.xz)));`);
    };
    this.lay = { value: new THREE.Vector4() };       // herbe couchée sous la voile étalée
    this.mesh = new THREE.InstancedMesh(tuft(), material, side * side);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.setColorAt(0, new THREE.Color());
    scene.add(this.mesh);
  }

  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); }

  update(terrain, x, z, agl) {
    this.mesh.visible = agl < CEILING;
    if (!this.mesh.visible) return;
    const { n, gap } = this, ci = Math.floor(x / gap) - (n >> 1), cj = Math.floor(z / gap) - (n >> 1);
    const m = Grass.m, c = Grass.c;
    let budget = 700, changed = false;                // étalé sur plusieurs images
    for (let a = 0; a < n && budget; a++) for (let b = 0; b < n && budget; b++) {
      const i = ci + a, j = cj + b, k = (((i % n) + n) % n) * n + (((j % n) + n) % n);
      const key = `${i},${j},${terrain.version}`;
      if (this.cells[k] === key) continue;
      this.cells[k] = key; budget--; changed = true;
      const h = Math.sin(i * 127.1 + j * 311.7) * 43758.5453, q = h - Math.floor(h);
      const h2 = Math.sin(i * 269.5 + j * 183.3) * 43758.5453, w = h2 - Math.floor(h2);
      const px = (i + q) * gap, pz = (j + w) * gap, p = terrain.colorAt(px, pz);
      const grows = p && p[1] > p[0] * 0.9 && p[1] > p[2] * 1.12 && p[1] > 45 && (p[1] > p[0] || p[0] < 175);   // ni sable ni route
      const s = grows ? 0.2 + 0.2 * w * q + 0.08 * q : 0;
      const wide = grows ? 1.5 + w : 0;
      m.makeRotationY(q * 6.28).scale(Grass.v.set(wide, s, wide)).setPosition(px, terrain.heightAt(px, pz) - 0.03, pz);
      this.mesh.setMatrixAt(k, m);
      if (grows) this.mesh.setColorAt(k, photoColor(c, ...p, 0.88 + 0.3 * q));
    }
    if (changed) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; }
  }
}
Grass.m = new THREE.Matrix4(); Grass.c = new THREE.Color(); Grass.v = new THREE.Vector3();
