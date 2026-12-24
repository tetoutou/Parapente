// Voile, suspentes et pilote en 3D, construits par le code.
import * as THREE from './three.module.js';

export function createGlider() {
  const root = new THREE.Group(), wing = new THREE.Group(), pilot = new THREE.Group();
  root.add(wing, pilot);
  const arc = 1.05, rad = 6.6, cells = 44, chordSteps = 12;
  const pt = (s, c, top) => {
    const th = s * arc, chord = 2.45 * Math.sqrt(1 - s * s * 0.82);
    const r = rad + (top ? 0.19 : -0.035) * chord * Math.sqrt(Math.max(c, 0)) * (1 - c) * 1.9;
    return new THREE.Vector3(Math.sin(th) * r, Math.cos(th) * r - rad + 6.4, (c - 0.35) * chord + s * s * 0.5);
  };
  const colors = [0xe8431f, 0xf6f3ee, 0x15335c, 0xff9d1c];
  const panels = [];
  for (let i = 0; i < cells; i++) for (const top of [1, 0]) {
    const geo = new THREE.PlaneGeometry(1, 1, 3, chordSteps), p = geo.attributes.position;
    for (let j = 0; j <= chordSteps; j++) for (let k = 0; k <= 3; k++) {
      const s = -1 + 2 * (i + k / 3) / cells, c = j / chordSteps, v = pt(s, c, top);
      if (top) {
        v.addScaledVector(new THREE.Vector3(Math.sin(s * arc), Math.cos(s * arc), 0),
          Math.sin(k / 3 * Math.PI) * 0.035 * (1 - c));
      }
      p.setXYZ(j * 4 + k, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    const a = Math.abs(-1 + 2 * (i + 0.5) / cells);
    const col = top ? (a > 0.82 ? colors[2] : a > 0.5 ? colors[0] : a > 0.38 ? colors[1] : colors[3])
      : (i % 6 < 3 ? 0xf2efe9 : 0xe8431f);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial(
      { color: col, side: THREE.DoubleSide, roughness: 0.55, emissive: col, emissiveIntensity: 0.18 }));
    mesh.userData.s = -1 + 2 * (i + 0.5) / cells;
    panels.push(mesh);
    wing.add(mesh);
  }

  const seg = [];
  const line = (a, b) => seg.push(a, b);
  for (const side of [-1, 1]) {
    const riser = new THREE.Vector3(side * 0.24, 0.62, 0);
    line(new THREE.Vector3(side * 0.22, 0.12, 0), riser);
    for (const c of [0.08, 0.34, 0.66]) for (const g of [[0.1, 0.22], [0.4, 0.52], [0.7, 0.82]]) {
      const mid = pt(side * (g[0] + g[1]) / 2, c, 0).lerp(riser, 0.34);
      line(riser, mid);
      for (const s of g) line(mid, pt(side * s, c, 0));
    }
    for (const s of [0.25, 0.55, 0.85]) line(new THREE.Vector3(side * 0.42, 0.75, 0.15), pt(side * s, 0.98, 0));
  }
  wing.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg),
    new THREE.LineBasicMaterial({ color: 0x1b1f26, transparent: true, opacity: 0.7 })));

  const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 });
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const limb = (parent, a, b, r, c) => {
    const d = b.clone().sub(a);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, d.length(), 4, 10), mat(c));
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
    parent.add(m);
  };
  limb(pilot, V(0, -0.42, 0.25), V(0, 0.2, 0.12), 0.23, 0x20262e);
  limb(pilot, V(0, -0.3, 0.34), V(0, 0.1, 0.3), 0.2, 0xc8361a);
  limb(pilot, V(0, 0.3, 0.08), V(0, 0.42, 0.05), 0.11, 0x2a6fb0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 14), mat(0xf5f5f2));
  head.position.set(0, 0.62, 0.02);
  pilot.add(head);

  const arms = [];
  for (const s of [-1, 1]) {
    limb(pilot, V(s * 0.14, -0.42, 0.2), V(s * 0.17, -0.34, -0.45), 0.11, 0x1b2533);
    limb(pilot, V(s * 0.17, -0.34, -0.45), V(s * 0.18, -0.78, -0.7), 0.085, 0x1b2533);
    limb(pilot, V(s * 0.18, -0.78, -0.7), V(s * 0.18, -0.82, -0.88), 0.08, 0x111111);
    const arm = new THREE.Group();
    arm.position.set(s * 0.24, 0.24, 0.08);
    limb(arm, V(0, 0, 0), V(s * 0.2, 0.06, -0.08), 0.075, 0x2a6fb0);
    limb(arm, V(s * 0.2, 0.06, -0.08), V(s * 0.18, 0.48, 0.04), 0.06, 0x2a6fb0);
    pilot.add(arm);
    arms.push(arm);
  }

  const reserve = new THREE.Mesh(new THREE.SphereGeometry(3, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2.6),
    new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, emissive: 0x555555 }));
  reserve.position.y = 5;
  reserve.visible = false;
  root.add(reserve);

  root.userData.pose = ({ left, right, collapse, reserve: open }) => {
    arms[0].position.y = 0.24 - left * 0.45;
    arms[1].position.y = 0.24 - right * 0.45;
    reserve.visible = open;
    wing.visible = !open;
    for (const m of panels) m.visible = !(collapse && m.userData.s * collapse > 0.35);
  };
  return root;
}
