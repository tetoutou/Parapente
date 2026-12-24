import * as THREE from './three.module.js';
import { createPilot, step, airAt, windVector, headingVector, thermalInCell, judgeLanding } from './flight.js';
import { Terrain } from './terrain.js';
import { createGlider } from './glider.js';
import { SITES } from './sites.js';

const $ = id => document.getElementById(id);
const show = (id, on) => $(id).classList.toggle('hidden', !on);

// ---------- Scène ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, 1, 0.3, 200000);
scene.fog = new THREE.FogExp2(0xaec8e0, 0.000035);
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.position.set(-25, 60, 30);
scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x4a5a35, 1.5), sun);

const sky = new THREE.Mesh(new THREE.SphereGeometry(150000, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, fog: false, depthWrite: false,
  vertexShader: 'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `varying vec3 d;
  float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
  float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  float fbm(vec2 p){float s=0.,a=.5;for(int k=0;k<4;k++){s+=a*n(p);p*=2.03;a*=.5;}return s;}
  void main(){float y=max(d.y,0.);vec3 c=mix(vec3(.68,.78,.88),vec3(.16,.38,.72),pow(y,.45));
  float cl=smoothstep(.55,.8,fbm(d.xz/(y+.12)*2.2+3.))*smoothstep(.015,.12,y);
  gl_FragColor=vec4(mix(c,vec3(.96),cl*.6),1.);}`,
}));
scene.add(sky);

// Reflets du ciel sur le casque et le tissu.
{
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: sky.material.vertexShader,
    fragmentShader: `varying vec3 d;void main(){vec3 up=mix(vec3(.75,.83,.92),vec3(.2,.42,.75),max(d.y,0.));
      gl_FragColor=vec4(mix(vec3(.22,.26,.18),up,smoothstep(-.15,.05,d.y)),1.);}`,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env).texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose();
}

const glider = createGlider();
glider.visible = false;
scene.add(glider);

// Cumulus : ils marquent le sommet des thermiques.
const puff = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 34 + (i * 37) % 60, y = 56 + (i * 23) % 26, r = 14 + (i * 13) % 18;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map: tex, depthWrite: false, opacity: 0.9 });
})();
const clouds = new THREE.Group();
scene.add(clouds);
let cloudKey = '';
function updateClouds() {
  const i = Math.floor(pilot.x / 650), j = Math.floor(pilot.z / 650);
  if (`${i},${j}` === cloudKey) return;
  cloudKey = `${i},${j}`;
  clouds.clear();
  if (!weather.thermal) return;
  const wind = windVector(weather.windFrom, weather.windSpeed);
  for (let a = i - 7; a <= i + 7; a++) for (let b = j - 7; b <= j + 7; b++) {
    const t = thermalInCell(a, b, weather);
    if (!t) continue;
    const drift = Math.max(0, weather.ceiling - terrain.heightAt(t.x, t.z)) / 5;
    const s = new THREE.Sprite(puff);
    s.position.set(t.x + wind.x * drift, weather.ceiling + 90, t.z + wind.z * drift);
    s.scale.set(t.radius * 3, t.radius * 1.8, 1);
    clouds.add(s);
  }
}

// ---------- Commandes ----------
const input = { left: 0, right: 0, accel: 0, ears: false };
const keys = new Set();
// Manettes de frein : la hauteur du doigt donne la position de la main.
const BRAKE_TOP = 0.37, BRAKE_BOTTOM = 0.87;       // fractions de la hauteur d'écran
for (const [id, side] of [['zoneL', 'left'], ['zoneR', 'right']]) {
  const zone = $(id);
  let pointer = null;
  const set = e => {
    input[side] = Math.min(1, Math.max(0, (e.clientY / innerHeight - BRAKE_TOP) / (BRAKE_BOTTOM - BRAKE_TOP)));
  };
  zone.addEventListener('pointerdown', e => { pointer = e.pointerId; zone.setPointerCapture(pointer); set(e); });
  zone.addEventListener('pointermove', e => { if (e.pointerId === pointer) set(e); });
  const release = e => { if (e.pointerId === pointer) { pointer = null; input[side] = 0; } };
  zone.addEventListener('pointerup', release);
  zone.addEventListener('pointercancel', release);
}
addEventListener('keydown', e => keys.add(e.key));
addEventListener('keyup', e => keys.delete(e.key));
const controls = () => ({
  left: keys.has('ArrowLeft') || keys.has('ArrowDown') ? 1 : input.left,
  right: keys.has('ArrowRight') || keys.has('ArrowDown') ? 1 : input.right,
  accel: keys.has('ArrowUp') ? 1 : input.accel,
  ears: input.ears,
});

// ---------- Son ----------
let audio = null;
function startAudio() {
  if (!$('optSound').checked) { stopAudio(); return; }
  if (audio) { audio.ctx.resume(); return; }
  const ctx = new AudioContext();
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  noise.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1; });
  const src = ctx.createBufferSource();
  src.buffer = noise; src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = 500;
  const wind = ctx.createGain();
  wind.gain.value = 0;
  src.connect(filter).connect(wind).connect(ctx.destination);
  src.start();
  const osc = ctx.createOscillator(), beep = ctx.createGain();
  osc.type = 'square'; beep.gain.value = 0;
  osc.connect(beep).connect(ctx.destination);
  osc.start();
  audio = { ctx, filter, wind, osc, beep, phase: 0 };
}
function stopAudio() { audio?.ctx.close(); audio = null; }
function updateAudio(dt) {
  if (!audio) return;
  const t = audio.ctx.currentTime;
  audio.wind.gain.setTargetAtTime(0.02 + pilot.speed * 0.006, t, 0.1);
  audio.filter.frequency.setTargetAtTime(250 + pilot.speed * 45, t, 0.1);
  let gain = 0;
  if (Math.min(pilot.left, pilot.right) > 0.7 && !pilot.stalled && pilot.y - height(pilot.x, pilot.z) > 15) {
    audio.phase = (audio.phase + dt * 9) % 1;   // alarme de basse vitesse
    gain = audio.phase < 0.5 ? 0.04 : 0;
    audio.osc.frequency.setTargetAtTime(330, t, 0.02);
  } else if (pilot.vy > 0.2) {                       // bips de montée
    audio.phase = (audio.phase + dt * (2 + pilot.vy * 1.5)) % 1;
    gain = audio.phase < 0.5 ? 0.04 : 0;
    audio.osc.frequency.setTargetAtTime(600 + pilot.vy * 180, t, 0.05);
  } else if (pilot.vy < -2.8) {               // alarme de chute
    gain = 0.03;
    audio.osc.frequency.setTargetAtTime(220, t, 0.05);
  }
  audio.beep.gain.setTargetAtTime(gain, t, 0.01);
}

// ---------- Partie ----------
let site = SITES[0], terrain = null, pilot = null, weather = null, target = null;
let state = 'menu', cameraMode = 0, stats = null, session = 0;
const camDir = new THREE.Vector3();
const height = (x, z) => terrain.heightAt(x, z);

SITES.forEach(s => {
  const b = document.createElement('button');
  b.innerHTML = `<b>${s.name}</b><small>${s.region}</small>`;
  b.className = s === site ? 'on' : '';
  b.dataset.id = s.id;
  b.onclick = () => {
    site = s;
    [...$('sites').children].forEach(c => c.classList.toggle('on', c === b));
  };
  $('sites').append(b);
});

function screen(name) {
  state = name;
  for (const id of ['menu', 'loading', 'paused', 'result']) show(id, id === name);
  show('hud', name === 'flying' || name === 'paused');
  if (name !== 'flying') { input.left = input.right = 0; audio?.ctx.suspend(); }
  else audio?.ctx.resume();
}

async function start() {
  const mine = ++session;
  screen('loading');
  startAudio();
  $('loadingText').textContent = 'Connexion internet nécessaire.';
  terrain?.dispose();
  terrain = new Terrain(scene, ...site.takeoff);
  glider.visible = false;
  cloudKey = ''; clouds.clear();
  const took = terrain;
  await took.prime(0, 0);
  if (mine !== session) return;
  if (!terrain.heightAt(0, 0) && !terrain.dems.size) {
    $('loadingText').textContent = 'Impossible de charger le relief. Vérifie la connexion, puis réessaie.';
    return;
  }

  // Direction de la pente au décollage.
  const gx = height(150, 0) - height(-150, 0), gz = height(0, 150) - height(0, -150);
  const downhill = (Math.atan2(-gx, gz) * 180 / Math.PI + 360) % 360;
  const windFrom = site.windFrom ?? downhill;
  const heading = windFrom * Math.PI / 180;
  const dir = headingVector(heading);
  const x = dir.x * 60, z = dir.z * 60;
  await terrain.prime(x, z, 1500);
  if (mine !== session) return;

  const ground = height(x, z);
  weather = {
    windFrom, windSpeed: +$('optWind').value, thermal: +$('optThermal').value,
    ceiling: Math.max(height(0, 0) + 900, 1200), seed: (Math.random() * 1000) | 0,
  };
  pilot = createPilot(x, Math.max(height(0, 0) + 25, ground + 50), z, heading);
  target = site.landing ? terrain.local(...site.landing) : null;
  stats = { time: 0, maxAlt: pilot.y, distance: 0, x: pilot.x, z: pilot.z };
  camDir.set(dir.x, 0, dir.z);
  camera.position.set(x - dir.x * 16, pilot.y + 6, z - dir.z * 16);
  input.accel = 0;
  input.ears = false;
  $('accel').classList.remove('on');
  $('ears').classList.remove('on');
  show('targetLabel', !!target); show('targetBox', !!target);
  terrain.update(x, z);
}

function begin() {
  glider.visible = true;
  screen('flying');
}

function finish() {
  const g = height(pilot.x, pilot.z), D = 15;
  const slope = Math.hypot(height(pilot.x + D, pilot.z) - height(pilot.x - D, pilot.z),
    height(pilot.x, pilot.z + D) - height(pilot.x, pilot.z - D)) / (2 * D);
  const water = slope < 0.01 && isWater();
  const r = judgeLanding(pilot, slope, water);
  pilot.y = g;
  screen('result');
  $('resultTitle').textContent = r.title;
  $('resultText').textContent = r.text;
  let line = `Temps de vol ${Math.floor(stats.time / 60)} min ${Math.floor(stats.time % 60)} s · ` +
    `altitude max ${Math.round(stats.maxAlt)} m · ${(stats.distance / 1000).toFixed(1)} km parcourus`;
  if (target && r.grade !== 'crash' && !water) {
    line += ` · à ${Math.round(Math.hypot(pilot.x - target.x, pilot.z - target.z))} m de la cible`;
  }
  $('resultStats').textContent = line;
}

/** Regarde la couleur de la photo sous le pilote. */
function isWater() {
  const down = new THREE.Raycaster(new THREE.Vector3(pilot.x, pilot.y + 500, pilot.z), new THREE.Vector3(0, -1, 0));
  const meshes = terrain.group.children.filter(m => m.visible && m.material.map);
  const hit = down.intersectObjects(meshes, false)[0];
  if (!hit) return false;
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d');
  g.drawImage(hit.object.material.map.image, Math.min(255, hit.uv.x * 256), Math.min(255, (1 - hit.uv.y) * 256), 1, 1, 0, 0, 1, 1);
  const [r, green, b] = g.getImageData(0, 0, 1, 1).data;
  return b > r + 8 && green > r + 8;
}

const arrow = (el, x, z) => {
  const bearing = Math.atan2(x, -z);
  el.style.transform = `rotate(${bearing - pilot.heading}rad)`;
};

let messageText = '';
function hud(air, agl) {
  $('alt').textContent = Math.round(pilot.y);
  $('agl').textContent = Math.round(agl);
  $('vario').textContent = (pilot.vy > 0 ? '+' : '') + pilot.vy.toFixed(1);
  $('varioBox').style.color = pilot.vy > 0.1 ? '#5dff8f' : pilot.vy < -2.5 ? '#ff6b5d' : '#fff';
  $('speed').textContent = Math.round(Math.hypot(pilot.vx, pilot.vz) * 3.6);
  $('wind').textContent = Math.round(weather.windSpeed * 3.6);
  $('distance').textContent = (stats.distance / 1000).toFixed(2);
  $('roll').textContent = Math.round(pilot.bank * 180 / Math.PI);
  $('pitch').textContent = Math.round(pilot.pitch * 180 / Math.PI);
  $('fromStart').textContent = (Math.hypot(pilot.x - stats.x, pilot.z - stats.z) / 1000).toFixed(2);
  arrow($('windArrow'), air.wx, air.wz);
  if (target) {
    const dx = target.x - pilot.x, dz = target.z - pilot.z, d = Math.hypot(dx, dz);
    $('target').textContent = d > 950 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`;
    arrow($('targetArrow'), dx, dz);
  }
  const c = controls();
  for (const [id, v] of [['zoneL', c.left], ['zoneR', c.right]]) {
    $(id).style.setProperty('--v', v);
    $(id).querySelector('em').textContent = `${Math.round(v * 100)} %`;
    $(id).classList.toggle('danger', v > 0.82);
  }
  const low = Math.min(c.left, c.right);
  const text = pilot.reserve ? 'Parachute de secours ouvert'
    : pilot.stalled ? 'DÉCROCHAGE : remonte les mains !'
    : pilot.spin ? `VRILLE : relève la main ${pilot.spin < 0 ? 'gauche' : 'droite'} !`
    : pilot.front ? 'FERMETURE FRONTALE'
    : pilot.surge > 0 ? 'ABATTÉE : un coup de frein pour temporiser !'
    : pilot.collapse ? `FERMETURE à ${pilot.collapse < 0 ? 'gauche' : 'droite'} : freine de ce côté !`
    : pilot.spiral > 0.55 ? 'SPIRALE ENGAGÉE : relâche doucement'
    : low > 0.7 && agl > 5 ? 'Vitesse très basse : risque de décrochage'
    : agl < 25 ? 'Prépare l\'arrondi'
    : air.turbulence > 0.5 ? 'Turbulences : tu es sous le vent'
    : '';
  if (text !== messageText) {
    messageText = text;
    $('message').textContent = text;
    show('message', !!text);
  }
}

function updateCamera(dt) {
  const dir = headingVector(pilot.heading);
  camDir.lerp(new THREE.Vector3(dir.x, 0, dir.z), 1 - Math.exp(-2.5 * dt)).normalize();
  if (cameraMode === 1) {          // vue pilote : l'horizon suit le tangage et le roulis
    const q = glider.quaternion;
    camera.position.set(0, 0.75, -0.2).applyQuaternion(q).add(glider.position);
    camera.up.set(0, 1, 0).applyQuaternion(q);
    camera.lookAt(new THREE.Vector3(0, -2.2, -20).applyQuaternion(q).add(glider.position));
    return;
  }
  const p = new THREE.Vector3(pilot.x, pilot.y, pilot.z);
  // La vue extérieure penche un peu avec la voile.
  camera.up.set(0, 1, 0).applyAxisAngle(camDir, pilot.bank * 0.18);
  const back = cameraMode === 2 ? 45 : 12;
  const want = new THREE.Vector3(p.x, p.y + 6 + back * 0.4, p.z).addScaledVector(camDir, -back);
  want.y = Math.max(want.y, height(want.x, want.z) + 3);
  camera.position.copy(want);
  camera.lookAt(p.x + camDir.x * 30, p.y - 4, p.z + camDir.z * 30);
}

const PIVOT = 4.5;
let last = performance.now(), terrainTimer = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (terrain && pilot && state !== 'menu') {
    terrainTimer -= dt;
    if (terrainTimer <= 0) { terrainTimer = 0.25; terrain.update(pilot.x, pilot.z); }
  }
  if (state === 'loading' && pilot && terrain) {
    const done = terrain.ready && terrain.busy < 12;
    $('loadingText').textContent = terrain.failures > 5 && !terrain.ready
      ? 'Le réseau répond mal, nouvelle tentative…' : `${terrain.photos} photos aériennes chargées`;
    if (done) begin();
  }
  if (state === 'flying') {
    const air = airAt(pilot.x, pilot.y, pilot.z, pilot.t, weather, height, pilot.heading);
    const c = controls();
    const px = pilot.x, pz = pilot.z;
    step(pilot, c, air, dt);
    stats.time += dt;
    stats.maxAlt = Math.max(stats.maxAlt, pilot.y);
    stats.distance += Math.hypot(pilot.x - px, pilot.z - pz);
    const agl = pilot.y - height(pilot.x, pilot.z) - 1;
    glider.userData.pose({
      ...c, collapse: pilot.collapse, reserve: pilot.reserve, ears: pilot.ears, front: pilot.front,
      stall: pilot.stalled, spin: pilot.spin, pitch: pilot.pitch,
    });
    hud(air, Math.max(0, agl));
    updateAudio(dt);
    updateClouds();
    if (agl <= 0) finish();
  }
  if (pilot && state !== 'loading' && state !== 'menu') {
    // L'ensemble bascule autour d'un point situé sous la voile : le pilote balance.
    glider.rotation.set(pilot.pitch * 0.6, -pilot.heading, -pilot.bank, 'YXZ');
    const swing = new THREE.Vector3(0, PIVOT, 0).applyQuaternion(glider.quaternion);
    glider.position.set(pilot.x, pilot.y + PIVOT, pilot.z).sub(swing);
    updateCamera(dt);
  }
  sky.position.copy(camera.position);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

$('fly').onclick = start;
$('again').onclick = start;
const menu = () => { session++; glider.visible = false; screen('menu'); };
$('cancel').onclick = menu;
document.querySelectorAll('.toMenu').forEach(b => { b.onclick = menu; });
$('pause').onclick = () => screen('paused');
$('resume').onclick = () => screen('flying');
$('camera').onclick = () => { cameraMode = (cameraMode + 1) % 3; };
$('accel').onclick = () => {
  input.accel = input.accel ? 0 : 1;
  $('accel').classList.toggle('on', !!input.accel);
};
$('ears').onclick = () => {
  input.ears = !input.ears;
  $('ears').classList.toggle('on', input.ears);
};
$('reserve').onclick = () => { if (state === 'flying') pilot.reserve = true; };
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'flying') screen('paused'); });
// Bouton retour d'Android : renvoie false quand l'application peut se fermer.
window.onBack = () => {
  if (state === 'menu') return false;
  if (state === 'flying') screen('paused'); else menu();
  return true;
};
window.game = { get state() { return state; }, get pilot() { return pilot; }, get terrain() { return terrain; }, get weather() { return weather; } };
requestAnimationFrame(frame);
