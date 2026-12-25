// Voile, suspentes et pilote en 3D, construits par le code.
// Repère : y vers le haut, -z vers l'avant, origine à l'assise du pilote.
import * as THREE from './three.module.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- Voile ----------
const CELLS = 48, PER_CELL = 4, CHORD_STEPS = 20;
const ARC = 0.93, RADIUS = 7.1, HEIGHT = 7.1, INTAKE = 0.06;

/** Point de la voile. s : envergure (-1..1), c : corde (0 bord d'attaque, 1 bord de fuite). */
function wingPoint(out, s, c, top, billow, pose) {
  const a = Math.abs(s);
  const th = s * ARC;
  const chord = 3.05 * Math.pow(1 - a ** 2.4 * 0.9, 0.62);      // plan elliptique, bouts fins
  const half = 5 * 0.16 * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c ** 3 - 0.1015 * c ** 4);
  const camber = 0.13 * c * (1 - c);
  const puff = Math.sin(billow * Math.PI) * 0.018 * smooth(0, 0.08, c) * (1 - smooth(0.7, 1, c));
  let offset = (camber + (top ? half : -half * 0.5)) * chord * (1 - 0.35 * a * a) + (top ? puff : -puff * 0.6);

  // Frein : le bord de fuite se rabat.
  const brake = s < 0 ? pose.left : pose.right;
  const flap = brake * smooth(0.55, 1, c) ** 2 * smooth(0.08, 0.4, a) * (1 - 0.5 * smooth(0.85, 1, a));
  offset -= flap * 0.3 * chord;

  // Replis : fermeture d'un côté, oreilles aux deux bouts, frontale au bord d'attaque.
  const side = pose.collapse ? pose.fold * smooth(0.2, 0.7, s * pose.side) * (1 - c * 0.45) : 0;
  const ears = pose.ears * smooth(0.66, 0.84, a) * (1 - c * 0.3);
  const front = pose.front * (1 - smooth(0.05, 0.6, c)) * (1 - 0.6 * a);
  const stall = pose.stall * Math.sin(s * 23 + c * 9) * 0.22 + pose.stall * a * a * 0.9;
  const fold = Math.max(side, ears);
  const r = RADIUS + offset - fold * (1.35 + 0.1 * Math.sin(s * 31 + c * 17)) - front * 0.9 + stall;

  const x = Math.sin(th) * r * (1 - fold * 0.12 - pose.stall * 0.18);
  let y = Math.cos(th) * r - RADIUS + HEIGHT - pose.stall * (1 - a) * 0.5;
  let z = (c - 0.36) * chord + a ** 2.2 * 0.75 + fold * 0.7 - flap * 0.08 + front * 0.6
    + pose.stall * (0.7 * (1 - a) - a * a * 0.8);
  // Décrochage d'un seul côté (vrille) : la demi-aile part en arrière.
  if (pose.spin * s > 0) { z += a * 1.6; y -= a * 0.4; }

  // Tangage autour des élévateurs.
  const angle = pose.pitch + pose.lay * 1.55;
  const cos = Math.cos(angle), sin = Math.sin(angle), h = y - 0.7;
  out.set(x, 0.7 + h * cos - z * sin, h * sin + z * cos);
  if (pose.lay > 0) {
    // Au sol : étalée derrière le pilote sur l'extrados, bord d'attaque au plus loin.
    const flat = smooth(0.6, 1, pose.lay);
    const zLaid = h + 0.7 - z;
    const wrinkle = 0.05 + 0.05 * Math.sin(s * 40 + c * 6) + offset * -0.25;
    out.z += (zLaid - out.z) * flat;
    const floor = -0.98 + out.z * pose.slope;
    out.y += (floor + Math.max(0.03, wrinkle + 0.1) - out.y) * flat;
    out.y = Math.max(out.y, floor + 0.03);
  }
  return out;
}

/** Tissu peint. u suit l'envergure, v la corde (0 = bord d'attaque). */
function wingTexture(top) {
  const W = 2048, H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const gradient = (c0, c1, c2) => {
    const gr = g.createLinearGradient(0, 0, W, 0);
    gr.addColorStop(0, c0); gr.addColorStop(0.5, c1); gr.addColorStop(1, c2 ?? c0);
    return gr;
  };
  /** Aplat symétrique entre deux courbes : [bout, milieu] en fractions de corde. */
  const band = (style, [e0, m0], [e1, m1]) => {
    g.fillStyle = style;
    g.beginPath();
    g.moveTo(0, e0 * H);
    g.bezierCurveTo(W * 0.2, e0 * H, W * 0.3, m0 * H, W * 0.5, m0 * H);
    g.bezierCurveTo(W * 0.7, m0 * H, W * 0.8, e0 * H, W, e0 * H);
    g.lineTo(W, e1 * H);
    g.bezierCurveTo(W * 0.8, e1 * H, W * 0.7, m1 * H, W * 0.5, m1 * H);
    g.bezierCurveTo(W * 0.3, m1 * H, W * 0.2, e1 * H, 0, e1 * H);
    g.closePath();
    g.fill();
  };
  g.fillStyle = '#f6f4ee';
  g.fillRect(0, 0, W, H);
  if (top) {
    band(gradient('#c4161c', '#ff6a13'), [0, 0], [1.1, 0.56]);
    band('#10284a', [1.1, 0.56], [1.25, 0.67]);
    band('#ffb81c', [0.62, 0.27], [0.86, 0.4]);
    band('#f6f4ee', [0.86, 0.4], [0.93, 0.44]);
    band('#10284a', [0, 0], [0.24, 0.09]);
  } else {
    band(gradient('#c4161c', '#ff6a13'), [0, 0.02], [0.3, 0.14]);
    band(gradient('#c4161c', '#ff7a1a'), [0.95, 0.4], [0.35, 0.66]);
    band('#10284a', [0.99, 0.66], [0.99, 0.71]);
  }
  for (const [x0, x1] of [[0, 0.055], [0.945, 1]]) {
    g.fillStyle = '#10284a';
    g.fillRect(x0 * W, 0, (x1 - x0) * W, H);
  }
  if (!top) {
    g.fillStyle = '#10284a';
    g.font = 'italic 900 104px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('AÉRA', 0.5 * W, 0.26 * H);
  }
  // Nervures, vues en transparence.
  for (let i = 0; i <= CELLS; i++) {
    const x = i / CELLS * W;
    const shade = g.createLinearGradient(x - 12, 0, x + 12, 0);
    shade.addColorStop(0, 'rgba(50,20,10,0)');
    shade.addColorStop(0.5, `rgba(50,20,10,${top ? 0.1 : 0.17})`);
    shade.addColorStop(1, 'rgba(50,20,10,0)');
    g.fillStyle = shade;
    g.fillRect(x - 12, 0, 24, H);
    g.fillStyle = 'rgba(30,10,0,.22)';
    g.fillRect(x - 1, 0, 2, H);
  }
  g.fillStyle = 'rgba(20,20,30,.7)';
  g.fillRect(0, H - 6, W, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.flipY = false;
  return tex;
}

/** Une surface (extrados, intrados ou fond des bouches) sous forme de bandes par caisson. */
function sheet(rows, place, material) {
  const cols = PER_CELL + 1, count = CELLS * cols * (rows + 1);
  const positions = new Float32Array(count * 3), uvs = new Float32Array(count * 2), index = [];
  let n = 0;
  for (let i = 0; i < CELLS; i++) {
    const base = i * cols * (rows + 1);
    for (let j = 0; j <= rows; j++) for (let k = 0; k <= PER_CELL; k++) {
      const s = -1 + 2 * (i + k / PER_CELL) / CELLS;
      uvs[n++] = (s + 1) / 2;
      uvs[n++] = place.c(j / rows);
    }
    for (let j = 0; j < rows; j++) for (let k = 0; k < PER_CELL; k++) {
      const a = base + j * cols + k, b = a + 1, c = a + cols, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(index);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const tmp = V(0, 0, 0);
  mesh.userData.shape = pose => {
    let p = 0;
    for (let i = 0; i < CELLS; i++) for (let j = 0; j <= rows; j++) for (let k = 0; k <= PER_CELL; k++) {
      place.point(tmp, -1 + 2 * (i + k / PER_CELL) / CELLS, j / rows, k / PER_CELL, pose);
      positions[p++] = tmp.x; positions[p++] = tmp.y; positions[p++] = tmp.z;
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
  };
  return mesh;
}

function fabric(map, glow) {
  return new THREE.MeshStandardMaterial({
    map, side: THREE.DoubleSide, roughness: 0.42, metalness: 0,
    emissive: 0xffffff, emissiveMap: map, emissiveIntensity: glow,   // tissu translucide
  });
}

function createWing() {
  const group = new THREE.Group();
  const curve = t => t * t * 0.6 + t * 0.4;
  const upperC = t => curve(t);
  const lowerC = t => INTAKE + (1 - INTAKE) * curve(t);
  const sheets = [
    sheet(CHORD_STEPS, { c: upperC, point: (o, s, t, b, pose) => wingPoint(o, s, upperC(t), true, b, pose) },
      fabric(wingTexture(true), 0.24)),
    sheet(CHORD_STEPS, { c: lowerC, point: (o, s, t, b, pose) => wingPoint(o, s, lowerC(t), false, b, pose) },
      fabric(wingTexture(false), 0.55)),
    sheet(1, {
      c: () => 0.5,
      point: (o, s, t, b, pose) => wingPoint(o, s, INTAKE * (1 + (1 - t)), t === 0, b, pose),
    }, new THREE.MeshBasicMaterial({ color: 0x241008, side: THREE.DoubleSide })),
  ];
  group.add(...sheets);
  return { group, shape: pose => sheets.forEach(m => m.userData.shape(pose)) };
}

// ---------- Suspentes ----------
const RISER_TOP = side => V(side * 0.23, 0.72, -0.02);

/** Suspentage épuré d'une voile moderne : deux plans et les freins. */
function createLines() {
  const rows = [{ c: 0.1, color: 0xe0442f }, { c: 0.58, color: 0x2f6fd0 }];
  const forks = [[[0.1, 0.26], [0.42, 0.56]], [[0.68, 0.78], [0.86, 0.94]]];
  const MAX = 300;
  const positions = new Float32Array(MAX * 3), colors = new Float32Array(MAX * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const lines = new THREE.LineSegments(geo,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72 }));
  lines.frustumCulled = false;
  const color = new THREE.Color(), thin = new THREE.Color(0x3a404a);

  const shape = (pose, hands) => {
    let n = 0;
    const seg = (a, b, col) => {
      for (const p of [a, b]) {
        p.toArray(positions, n * 3);
        col.toArray(colors, n * 3);
        n++;
      }
    };
    const at = (s, c) => wingPoint(V(0, 0, 0), s, c, false, 0, pose);
    const mean = list => list.reduce((a, p) => a.add(p), V(0, 0, 0)).divideScalar(list.length);
    for (const side of [-1, 1]) {
      const riser = RISER_TOP(side);
      for (const row of rows) {
        color.set(row.color);
        for (const group of forks) {
          const nodes = group.map(pair => {
            const ends = pair.map(s => at(side * s, row.c));
            const node = mean(ends.map(e => e.clone())).lerp(riser, 0.3);
            ends.forEach(e => seg(node, e, thin));
            return node;
          });
          const low = mean(nodes.map(p => p.clone())).lerp(riser, 0.45);
          nodes.forEach(node => seg(low, node, thin));
          seg(riser, low, color);
        }
      }
      const hand = hands[side < 0 ? 0 : 1];
      color.set(0xff8a2a);
      const node = at(side * 0.55, 1).lerp(hand, 0.45);
      seg(hand, node, color);
      for (const s of [0.24, 0.46, 0.68, 0.88]) seg(node, at(side * s, 1), thin);
    }
    geo.setDrawRange(0, n);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  };
  return { object: lines, shape };
}

// ---------- Pilote ----------
/** Volume lisse passant par des sections elliptiques : [x, y, z, rayon horizontal, rayon vertical]. */
function loft(sections, material, sides = 22, flat = 0.8) {
  const path = new THREE.CatmullRomCurve3(sections.map(s => V(s[0], s[1], s[2])), false, 'centripetal');
  const rings = (sections.length - 1) * 6;
  const positions = [], index = [];
  const up = V(0, 1, 0), right = V(1, 0, 0);
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const k = Math.min(sections.length - 2, Math.floor(t * (sections.length - 1)));
    const f = t * (sections.length - 1) - k;
    const rx = THREE.MathUtils.lerp(sections[k][3], sections[k + 1][3], f);
    const ry = THREE.MathUtils.lerp(sections[k][4], sections[k + 1][4], f);
    const centre = path.getPoint(t), tangent = path.getTangent(t);
    const a = right.clone().addScaledVector(tangent, -tangent.x).normalize();
    const b = new THREE.Vector3().crossVectors(tangent, a).normalize();
    if (b.dot(up) < 0 && Math.abs(tangent.y) < 0.7) b.negate();
    for (let j = 0; j <= sides; j++) {
      const ang = j / sides * Math.PI * 2;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const p = centre.clone()
        .addScaledVector(a, Math.sign(cos) * Math.abs(cos) ** flat * rx)
        .addScaledVector(b, Math.sign(sin) * Math.abs(sin) ** flat * ry);
      positions.push(p.x, p.y, p.z);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = i * (sides + 1) + j, b = a + 1, c = a + sides + 1, d = c + 1;
    index.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  material.side = THREE.DoubleSide;
  return new THREE.Mesh(geo, material);
}

const cloth = (color, roughness = 0.82) => new THREE.MeshStandardMaterial({ color, roughness });
const gloss = color => new THREE.MeshPhysicalMaterial({ color, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.12 });

function tube(points, radius, material, segments = 24) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => V(...p)));
  return new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, 8), material);
}

/** Membre conique entre deux articulations, avec une rotule à chaque bout. */
function limb(r0, r1, material) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, 16, 1, true), material);
  const a = new THREE.Mesh(new THREE.SphereGeometry(r0, 16, 12), material);
  const b = new THREE.Mesh(new THREE.SphereGeometry(r1, 16, 12), material);
  group.add(body, a, b);
  group.userData.join = (from, to) => {
    const d = to.clone().sub(from), length = d.length();
    body.position.copy(from).addScaledVector(d, 0.5);
    body.scale.y = length;
    body.quaternion.setFromUnitVectors(V(0, 1, 0), d.divideScalar(length));
    a.position.copy(from);
    b.position.copy(to);
  };
  return group;
}

function createHelmet() {
  const head = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.145, 40, 28), gloss(0xf4f4f1));
  shell.scale.set(0.95, 0.98, 1.12);
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.139, 0.013, 8, 48, Math.PI * 1.1), gloss(0xe8431f));
  stripe.rotation.set(0, Math.PI / 2, -0.15);
  stripe.scale.set(1.14, 1.0, 1);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.128, 0.012, 8, 40), cloth(0x15171b, 0.6));
  rim.rotation.x = Math.PI / 2 + 0.12;
  rim.position.y = -0.07;
  rim.scale.set(0.96, 1.12, 1);
  const visor = new THREE.Mesh(
    new THREE.SphereGeometry(0.149, 32, 12, Math.PI * 1.17, Math.PI * 0.66, Math.PI * 0.38, Math.PI * 0.24),
    new THREE.MeshPhysicalMaterial({ color: 0x0c1522, roughness: 0.05, metalness: 0.7, side: THREE.DoubleSide }));
  visor.scale.set(0.96, 0.98, 1.14);
  const chin = new THREE.Mesh(new THREE.SphereGeometry(0.07, 20, 14), cloth(0xc9966f, 0.7));
  chin.position.set(0, -0.085, -0.075);
  head.add(shell, stripe, rim, visor, chin);
  return head;
}

function createPilot() {
  const pilot = new THREE.Group();
  const jacket = cloth(0x2b7cc4), jacketDark = cloth(0x1d5488), harness = cloth(0x2a2f39, 0.65);
  const accent = cloth(0xc8361a, 0.6), strap = cloth(0x0e1013, 0.9), metal =
    new THREE.MeshStandardMaterial({ color: 0xc9ced6, roughness: 0.25, metalness: 0.95 });

  // Cocon : enveloppe les jambes jusqu'aux pieds. Caché au sol et pour l'atterrissage.
  const pod = new THREE.Group();
  pilot.add(pod);
  pod.add(loft([
    [0, -0.3, 0.52, 0.02, 0.02], [0, -0.31, 0.42, 0.13, 0.13], [0, -0.35, 0.22, 0.235, 0.19],
    [0, -0.39, -0.08, 0.25, 0.165], [0, -0.4, -0.45, 0.2, 0.135], [0, -0.42, -0.82, 0.15, 0.105],
    [0, -0.43, -1.12, 0.1, 0.082], [0, -0.43, -1.27, 0.02, 0.02],
  ], harness));
  // Liserés du cocon
  for (const s of [-1, 1]) {
    pod.add(tube([[s * 0.1, -0.3, 0.44], [s * 0.225, -0.31, 0.18], [s * 0.24, -0.35, -0.1],
      [s * 0.19, -0.37, -0.46], [s * 0.14, -0.39, -0.82], [s * 0.085, -0.41, -1.14]], 0.017, accent, 40));
  }
  // Dosseret : protection dorsale et secours.
  pilot.add(loft([
    [0, -0.42, 0.25, 0.1, 0.07], [0, -0.3, 0.31, 0.215, 0.12], [0, -0.08, 0.32, 0.19, 0.11],
    [0, 0.12, 0.3, 0.14, 0.08], [0, 0.22, 0.26, 0.04, 0.03],
  ], harness, 22, 0.6));
  pilot.add(loft([[0, -0.27, 0.425, 0.01, 0.005], [0, -0.2, 0.425, 0.12, 0.02],
    [0, -0.04, 0.425, 0.11, 0.02], [0, 0.05, 0.4, 0.01, 0.005]], accent, 16, 0.6));
  // Buste
  pilot.add(loft([
    [0, -0.36, 0.08, 0.15, 0.11], [0, -0.16, 0.12, 0.155, 0.11], [0, 0.06, 0.16, 0.2, 0.125],
    [0, 0.19, 0.16, 0.215, 0.11], [0, 0.27, 0.14, 0.1, 0.075], [0, 0.34, 0.11, 0.058, 0.055],
  ], jacket, 26, 0.75));
  pilot.add(loft([[0, 0.24, 0.215, 0.02, 0.01], [0, 0.19, 0.255, 0.16, 0.045],
    [0, 0.12, 0.265, 0.13, 0.03], [0, 0.07, 0.27, 0.02, 0.01]], jacketDark, 18, 0.7));
  // Sangles d'épaules, sellette et mousquetons
  for (const s of [-1, 1]) {
    pilot.add(tube([[s * 0.13, -0.06, 0.34], [s * 0.14, 0.2, 0.28], [s * 0.135, 0.29, 0.15],
      [s * 0.12, 0.17, 0.035], [s * 0.19, -0.1, 0.0]], 0.022, strap));
    pilot.add(tube([[s * 0.19, -0.28, 0.2], [s * 0.245, -0.12, 0.08], [s * 0.235, 0.08, 0.0]], 0.02, strap));
    const carabiner = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.008, 8, 20), metal);
    carabiner.position.set(s * 0.235, 0.11, 0);
    carabiner.rotation.y = Math.PI / 2;
    carabiner.scale.y = 1.4;
    pilot.add(carabiner);
    // Élévateurs : un par rangée.
    for (const [dz, color] of [[-0.07, 0xd9342b], [-0.02, 0x22262d], [0.04, 0x22262d]]) {
      pilot.add(tube([[s * 0.235, 0.14, 0], [s * 0.23, 0.45, dz * 0.6], [s * 0.23, 0.72, dz * 0.3 - 0.02]],
        0.009, cloth(color, 0.9), 10));
    }
  }
  pilot.add(tube([[-0.19, -0.02, 0.0], [0, -0.04, -0.01], [0.19, -0.02, 0.0]], 0.018, strap));
  // Instruments posés sur le cocon
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.15), strap);
  deck.position.set(0, -0.215, -0.17);
  deck.rotation.x = 0.35;
  const screen = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.01, 0.085),
    new THREE.MeshStandardMaterial({ color: 0x9fd8b0, emissive: 0x3c6e4a, roughness: 0.2 }));
  screen.position.y = 0.022;
  deck.add(screen);
  pod.add(deck);

  // Jambes, visibles quand le cocon est ouvert.
  const trousers = cloth(0x343a46), boots = cloth(0x4a3a2c, 0.7);
  const legGroup = new THREE.Group();
  pilot.add(legGroup);
  legGroup.add(loft([[0, -0.24, 0.1, 0.16, 0.12], [0, -0.38, 0.1, 0.17, 0.125], [0, -0.45, 0.09, 0.1, 0.09]], trousers));
  const legs = [-1, 1].map(side => {
    const thigh = limb(0.092, 0.066, trousers), shin = limb(0.064, 0.046, trousers), ankle = limb(0.052, 0.055, boots);
    const boot = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.15, 4, 12), boots);
    boot.scale.set(0.95, 1, 0.85);
    legGroup.add(thigh, shin, ankle, boot);
    return { side, thigh, shin, ankle, boot };
  });
  /** stride : phase de la foulée ; effort : 0 immobile, 1 pleine course. */
  const moveLegs = (stride, effort) => legs.forEach(({ side, thigh, shin, ankle, boot }) => {
    const a = stride + (side > 0 ? Math.PI : 0);
    const hip = V(side * 0.095, -0.4, 0.09);
    const foot = V(side * 0.11, -0.9 + Math.max(0, Math.cos(a)) * 0.24 * effort, 0.08 - Math.sin(a) * 0.4 * effort);
    const L = 0.29, to = foot.clone().sub(hip);
    const d = clamp(to.length(), 0.1, 2 * L - 0.004);
    to.normalize();
    foot.copy(hip).addScaledVector(to, d);
    const forward = V(0, 0.1, -1);
    forward.addScaledVector(to, -forward.dot(to)).normalize();
    const knee = hip.clone().addScaledVector(to, d / 2).addScaledVector(forward, Math.sqrt(L * L - d * d / 4));
    thigh.userData.join(hip, knee);
    shin.userData.join(knee, foot);
    ankle.userData.join(knee.clone().lerp(foot, 0.75), foot);
    boot.position.copy(foot).add(V(0, -0.045, -0.055));
    boot.rotation.set(Math.PI / 2 + Math.max(0, -Math.sin(a)) * 0.5 * effort, 0, 0);
  });
  moveLegs(0, 0);

  const head = createHelmet();
  head.position.set(0, 0.47, 0.08);
  pilot.add(head);

  const arms = [-1, 1].map(side => {
    const upper = limb(0.078, 0.056, jacket), lower = limb(0.056, 0.038, jacket), cuff = limb(0.043, 0.041, strap);
    const glove = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.047, 16, 12), strap);
    palm.scale.set(0.8, 1.15, 1);
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.015, 0.045, 4, 8), strap);
    thumb.position.set(-side * 0.035, 0.012, -0.022);
    thumb.rotation.z = side * 0.8;
    const toggle = new THREE.Mesh(new THREE.TorusGeometry(0.047, 0.012, 8, 20), accent);
    toggle.position.y = 0.012;
    toggle.rotation.y = Math.PI / 2;
    glove.add(palm, thumb, toggle);
    pilot.add(upper, lower, cuff, glove);
    return { side, upper, lower, cuff, glove, hand: V(0, 0, 0) };
  });

  /** Place les bras : mains hautes bras relevés, basses freins à fond. */
  const moveArms = pose => arms.map(arm => {
    const { side } = arm;
    const pull = side < 0 ? pose.left : pose.right;
    const shoulder = V(side * 0.215, 0.19, 0.15);
    const hand = arm.hand.set(side * (0.37 - 0.07 * pull), 0.6 - 0.72 * pull, -0.03 + 0.09 * pull);
    // Coude : intersection des deux segments, déporté vers l'extérieur.
    const L1 = 0.31, L2 = 0.29;
    const to = hand.clone().sub(shoulder);
    const d = clamp(to.length(), 0.08, L1 + L2 - 0.005);
    to.normalize();
    const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const bend = V(side, -0.45, 0.35).addScaledVector(to, -V(side, -0.45, 0.35).dot(to)).normalize();
    const elbow = shoulder.clone().addScaledVector(to, along)
      .addScaledVector(bend, Math.sqrt(Math.max(0, L1 * L1 - along * along)));
    arm.upper.userData.join(shoulder, elbow);
    arm.lower.userData.join(elbow, hand);
    arm.cuff.userData.join(elbow.clone().lerp(hand, 0.82), hand);
    arm.glove.position.copy(hand);
    return hand;
  });

  const standing = on => { pod.visible = !on; legGroup.visible = on; };
  return { group: pilot, head, moveArms, moveLegs, standing };
}

function createReserve() {
  const group = new THREE.Group();
  for (let i = 0; i < 20; i++) {
    const gore = new THREE.Mesh(
      new THREE.SphereGeometry(3, 4, 10, i / 20 * Math.PI * 2, Math.PI / 10, 0.09, Math.PI / 2.7),
      new THREE.MeshStandardMaterial({
        color: i % 2 ? 0xf4f2ec : 0xf15a1c, side: THREE.DoubleSide,
        emissive: i % 2 ? 0x555550 : 0x50200a, roughness: 0.6,
      }));
    group.add(gore);
  }
  const rim = [];
  const r = 3 * Math.sin(0.09 + Math.PI / 2.7), y = 3 * Math.cos(0.09 + Math.PI / 2.7);
  for (let i = 0; i < 20; i++) {
    const a = i / 20 * Math.PI * 2;
    rim.push(V(Math.cos(a) * r, y, Math.sin(a) * r), V(0, -4.6, 0));
  }
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(rim),
    new THREE.LineBasicMaterial({ color: 0x2c3038 })));
  group.position.y = 5.2;
  return group;
}

export function createGlider() {
  const root = new THREE.Group();
  const wing = createWing(), lines = createLines(), pilot = createPilot(), reserve = createReserve();
  const canopy = new THREE.Group();
  canopy.add(wing.group, lines.object);
  reserve.visible = false;
  root.add(canopy, pilot.group, reserve);

  const pose = { left: 0, right: 0, side: 0, fold: 0, collapse: false, ears: 0, front: 0, stall: 0, spin: 0, pitch: 0, lay: 0, slope: 0 };
  let drawn = '';
  root.userData.pose = ({ left = 0, right = 0, collapse = 0, reserve: open = false,
    ears = 0, front = 0, stall = false, spin = 0, pitch = 0, shift = 0,
    legs = false, stride = 0, effort = 0, lay = 0, slope = 0 }) => {
    // Lissage : la voile et les bras ne sautent pas d'une position à l'autre.
    pose.left += (left - pose.left) * 0.18;
    pose.right += (right - pose.right) * 0.18;
    if (collapse) pose.side = collapse;
    pose.fold += ((collapse ? 1 : 0) - pose.fold) * (collapse ? 0.2 : 0.08);
    pose.collapse = pose.fold > 0.01;
    pose.ears = ears;
    pose.front += ((front ? 1 : 0) - pose.front) * 0.15;
    pose.stall += ((stall ? 1 : 0) - pose.stall) * 0.1;
    pose.spin = spin;
    pose.pitch = pitch * (legs && effort ? 1 : 0.45);   // avance de la voile sur le pilote
    pose.lay = lay;                // 0 : au-dessus de la tête, 1 : étalée au sol
    pose.slope = slope;
    pilot.standing(legs);
    if (legs) pilot.moveLegs(stride, effort);
    reserve.visible = open;
    canopy.visible = !open;
    pilot.head.rotation.set(0, (pose.left - pose.right) * 0.5, 0);
    pilot.group.rotation.z = (pose.left - pose.right) * 0.08 - shift * 0.24;   // appui sellette
    pilot.group.position.x = shift * 0.07;
    const key = [pose.left, pose.right, pose.fold * pose.side, pose.ears, pose.front, pose.stall, pose.spin, pose.pitch, pose.lay,
      pose.lay ? slope : 0, shift]
      .map(v => v.toFixed(2)).join();
    if (key === drawn) return;
    drawn = key;
    const hands = pilot.moveArms(pose).map(h => h.clone().applyEuler(pilot.group.rotation).add(pilot.group.position));
    wing.shape(pose);
    lines.shape(pose, hands);
  };
  root.userData.pose({});
  return root;
}
