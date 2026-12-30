import * as THREE from './three.module.js';
import { createPilot, step, airAt, windVector, headingVector, thermalInCell, judgeLanding, meanAir, moveHand, createLaunch, stepLaunch } from './flight.js';
import { Terrain } from './terrain.js';
import { createGlider } from './glider.js';
import { SITES } from './sites.js';
import { photosFor } from './imagery.js';
import { SUN, shared, quality, createSky, cloudMaterials } from './atmosphere.js';
import { Forest } from './trees.js';
import { Grass } from './grass.js';
import { Buildings } from './buildings.js';
import { AirView } from './airview.js';
import { PickMap } from './map.js';
import { Calibration, STEPS, readSimulator, recentre, complete } from './simu.js';
import { realWinds, refresh, compassPoint } from './wind.js';

const $ = id => document.getElementById(id);
const show = (id, on) => $(id).classList.toggle('hidden', !on);

// ---------- Scène ----------
const DESKTOP = !window.Native && matchMedia('(pointer: fine)').matches;
document.body.classList.toggle('desktop', DESKTOP);
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, DESKTOP ? 2 : 1.75));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, 1, 0.3, 200000);
scene.fog = new THREE.FogExp2(0xaec8e0, 0.000045);
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.position.copy(SUN).multiplyScalar(100);
scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x4a5a35, 1.5), sun);

const sky = createSky();
scene.add(sky);

// Reflets du ciel sur le casque et le tissu.
{
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d;void main(){vec3 up=mix(vec3(.75,.83,.92),vec3(.2,.42,.75),max(d.y,0.));
      gl_FragColor=vec4(mix(vec3(.22,.26,.18),up,smoothstep(-.15,.05,d.y)),1.);}`,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env).texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose();
}

const forest = new Forest(renderer);
// Android peut vider la mémoire graphique : on refait alors les images des arbres.
$('view').addEventListener('webglcontextrestored', () => { forest.uniforms.uViews.value = forest.photograph(renderer); });
let grass = null, buildings = null, airView = null;
const glider = createGlider();
glider.visible = false;
scene.add(glider);

// Cumulus : ils marquent le sommet des thermiques.
const puffs = cloudMaterials();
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
  for (let a = i - 11; a <= i + 11; a++) for (let b = j - 11; b <= j + 11; b++) {
    const t = thermalInCell(a, b, weather);
    if (!t) continue;
    const drift = Math.max(0, weather.ceiling - terrain.heightAt(t.x, t.z)) / 5;
    const s = new THREE.Sprite(puffs[Math.abs(a * 7 + b * 13) % puffs.length]);
    const width = t.radius * (4.5 + Math.abs(a * 5 + b * 3) % 4 * 0.7);
    s.center.set(0.5, 0.1);               // base plate, à l'altitude du plafond
    s.position.set(t.x + wind.x * drift, weather.ceiling + 60, t.z + wind.z * drift);
    s.scale.set(width, width * 0.56, 1);
    clouds.add(s);
  }
}

// ---------- Commandes ----------
const input = { left: 0, right: 0, accel: 0, ears: false, go: false, shift: null };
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

// ---------- Clavier et manette de jeu ----------
// Les touches tirent les freins progressivement, comme un bras. Maj permet d'aller à fond.
const hand = { left: 0, right: 0, accel: 0 };
let pad = null, padButtons = [], reserveHold = 0;
const SHORTCUTS = {
  e: () => $('ears').click(), v: () => $('camera').click(), b: () => $('air').click(), f: fullscreen,
};
function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {});
}
const togglePause = () => {
  if (state === 'flying') screen('paused'); else if (state === 'paused') screen('flying');
};
addEventListener('keydown', e => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if ((key === 'p' || key === 'Escape') && !e.repeat) {
    if (state === 'flying' || state === 'paused') togglePause();
    else if (key === 'Escape') window.onBack();
    return;
  }
  if (state !== 'flying') return;
  if (key === ' ' || key.startsWith('Arrow')) e.preventDefault();
  keys.add(key);
  if (!e.repeat) SHORTCUTS[key]?.();
});
addEventListener('keyup', e => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
addEventListener('blur', () => keys.clear());

function updateHands(dt) {
  // Près du sol, la main peut aller plus vite : arrondi et décollage.
  const near = !!launch || pilot.y - height(pilot.x, pilot.z) < 12;
  const pull = (side, wanted, down, up) => {
    const step = (wanted > hand[side] ? down : up) * dt;
    hand[side] += Math.max(-step, Math.min(step, wanted - hand[side]));
  };
  const deep = keys.has('Shift') ? 1 : 0.5, both = keys.has('ArrowDown'), full = both && near && !launch ? Math.max(0.8, deep) : deep;
  for (const [side, key, button] of [['left', 'ArrowLeft', 6], ['right', 'ArrowRight', 7]]) {
    const wanted = Math.max(input[side], both ? full : keys.has(key) ? deep : 0, pad?.buttons[button]?.value ?? 0);
    hand[side] = moveHand(hand[side], wanted, dt, near);
  }
  pull('accel', keys.has('ArrowUp') ? 1 : 0, 1.5, 2);
  reserveHold = keys.has('r') || pad?.buttons[8]?.pressed ? reserveHold + dt : 0;
  if (reserveHold > 0.8) { reserveHold = -Infinity; $('reserve').click(); }
}

/** Gâchettes : freins. Stick gauche : sellette. A : courir, B : accélérateur, X : oreilles, Y : vue, RB : air. */
function readPad() {
  const all = [...(navigator.getGamepads?.() ?? [])].filter(g => g?.connected);
  readSimu(all);
  pad = all.find(g => g.mapping === 'standard' && g.id !== simu?.id) ?? null;
  const now = pad ? pad.buttons.map(b => b.pressed) : [];
  const hit = i => now[i] && !padButtons[i];
  if (hit(9)) togglePause();
  if (state === 'flying') { if (hit(2)) SHORTCUTS.e(); if (hit(3)) SHORTCUTS.v(); if (hit(5)) SHORTCUTS.b(); }
  else if (hit(0)) {
    if (state === 'menu' || state === 'result') start();
    else if (state === 'paused') togglePause();
  }
  padButtons = now;
}

// ---------- Simulateur ----------
let simu = null, simuNow = null, simuAxes = null, calibration = null, simuLast = 0;
try { simu = JSON.parse(localStorage.getItem('simu')); } catch { /* aucun réglage */ }
if (!complete(simu)) simu = null;
const saveSimu = () => { try { localStorage.setItem('simu', JSON.stringify(simu)); } catch { /* stockage refusé */ } };

function readSimu(all) {
  const device = all.find(g => g.id === (calibration?.result.id ?? simu?.id));
  const values = g => [[...g.axes], g.buttons.map(b => b.pressed)];
  const now = performance.now(), dt = Math.min(0.1, (now - simuLast) / 1000);
  simuLast = now;
  if (state === 'simu') { showSimu(all, device, values, dt); return; }
  const before = simuNow;
  simuNow = null; simuAxes = null;
  if (!simu || !device) return;
  simuAxes = values(device)[0];
  simuNow = readSimulator(simu, ...values(device));
  if (!before) return;                   // tout juste branché, ou sortie du réglage
  const hit = k => simuNow[k] && !before[k];
  if (state === 'flying') { if (hit('view')) $('camera').click(); if (hit('reserve')) $('reserve').click(); }
  else if (hit('go')) {
    if (state === 'menu' || state === 'result') start();
    else if (state === 'paused') togglePause();
  }
}

function showSimu(all, device, values, dt) {
  simuNow = null;
  if (calibration) {
    const held = device ? calibration.feed(...values(device), dt) : 0;
    if (calibration.done) {
      simu = calibration.result; calibration = null; saveSimu();
    } else {
      const { step } = calibration;
      $('simuText').textContent = !device ? 'Boîtier débranché : rebranche-le, puis appuie sur un bouton.'
        : calibration.warning || (calibration.releasing ? 'Bien ! Relâche et reviens au milieu.' : step.text);
      $('simuStep').textContent = `Étape ${calibration.index + 1} sur ${STEPS.length}${step.optional ? ' · facultative' : ''}`;
      $('simuHeld').style.width = `${held * 100}%`;
      show('simuSkip', !!step.optional);
    }
  }
  show('simuProgress', !!calibration);
  show('simuLive', !calibration && !!simu);
  show('simuForget', !calibration && !!simu);
  show('simuStart', !calibration);
  if (calibration) return;
  show('simuSkip', false);
  const found = device ?? all[0];
  $('simuStart').disabled = !found;
  $('simuStart').textContent = simu ? 'Refaire le réglage' : 'Commencer le réglage';
  $('simuText').textContent = !found ? 'Branche le boîtier en USB, puis appuie sur un de ses boutons.'
    : !simu ? `Boîtier trouvé : ${found.id.replace(/\s*\(.*/, '')}. Le réglage prend une minute.`
    : !device ? 'Ton boîtier réglé n\'est pas branché. Un autre appareil est présent : tu peux refaire le réglage.'
    : 'Tout est prêt. Essaie tes commandes :';
  if (!simu) return;
  const c = device ? readSimulator(simu, ...values(device)) : { left: 0, right: 0, accel: 0, shift: 0 };
  for (const [id, v] of [['simuL', c.left], ['simuR', c.right], ['simuA', c.accel]]) $(id).style.width = `${v * 100}%`;
  $('simuS').style.left = `${50 + c.shift * 46}%`;
  $('simuB').textContent = [c.go && 'GONFLER', c.view && 'VUE', c.reserve && 'SECOURS'].filter(Boolean).join(' · ') || '–';
}
$('simuOpen').onclick = () => screen('simu');
$('simuBack').onclick = () => { calibration = null; screen('menu'); };
$('simuSkip').onclick = () => calibration?.skip();
$('simuForget').onclick = () => { simu = null; try { localStorage.removeItem('simu'); } catch { /* stockage refusé */ } };
$('simuStart').onclick = () => {
  const all = [...navigator.getGamepads()].filter(g => g?.connected);
  const device = all.find(g => g.id === simu?.id) ?? all.find(g => g.mapping !== 'standard') ?? all[0];
  if (device) calibration = new Calibration(device.id);
};
SHORTCUTS.c = () => { if (simu && simuAxes) { recentre(simu, simuAxes); saveSimu(); } };

const padShift = () => {
  const x = pad?.axes[0] ?? 0;
  return Math.abs(x) < 0.12 ? 0 : Math.sign(x) * (Math.abs(x) - 0.12) / 0.88;
};

// Sellette : curseur, ou inclinaison du téléphone comme un volant.
{
  const zone = $('shift');
  const set = e => {
    const r = zone.getBoundingClientRect();
    input.shift = Math.min(1, Math.max(-1, (e.clientX - r.left - r.width / 2) / (r.width / 2 - 18)));
  };
  zone.addEventListener('pointerdown', e => { zone.setPointerCapture(e.pointerId); set(e); });
  zone.addEventListener('pointermove', e => { if (input.shift !== null) set(e); });
  for (const type of ['pointerup', 'pointercancel']) zone.addEventListener(type, () => { input.shift = null; });
  const go = $('go');
  go.addEventListener('pointerdown', e => { go.setPointerCapture(e.pointerId); input.go = true; });
  for (const type of ['pointerup', 'pointercancel']) go.addEventListener(type, () => { input.go = false; });
}
show('tiltLabel', !!window.Native);
function weightShift() {
  if (keys.has('q') || keys.has('a')) return -1;
  if (keys.has('d')) return 1;
  if (input.shift !== null) return input.shift;
  if (padShift()) return padShift();
  if (simuNow) return simuNow.shift;
  if (!window.Native || !$('optTilt').checked) return 0;
  const angle = window.Native.tilt();             // radians, positif vers la droite
  const beyond = Math.max(0, Math.abs(angle) - 0.05);
  return Math.sign(angle) * Math.min(1, beyond / 0.4);
}
const controls = () => ({
  left: Math.max(hand.left, simuNow?.left ?? 0),       // sur le simulateur, c'est ton vrai bras qui dose
  right: Math.max(hand.right, simuNow?.right ?? 0),
  accel: Math.max(input.accel, hand.accel, pad?.buttons[1]?.value ?? 0, simuNow?.accel ?? 0),
  ears: input.ears,
  go: input.go || keys.has(' ') || !!pad?.buttons[0]?.pressed || !!simuNow?.go,
  shift: weightShift(),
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
  if (launch) gain = 0;
  else if (Math.min(pilot.left, pilot.right) > 0.7 && !pilot.stalled && pilot.y - height(pilot.x, pilot.z) > 15) {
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
let launch = null, sinceLift = 0, stride = 0;
let state = 'menu', cameraMode = 0, stats = null, session = 0;
const camDir = new THREE.Vector3();
const height = (x, z) => terrain.heightAt(x, z);

// ---------- Vent réel ----------
let winds = [], windsFor = null, slopeHere = null;
const isLive = () => $('optWind').value === 'live';
const chosenWind = () => winds.find(w => String(w.id) === $('optStation').value) ?? null;
const kmh = v => Math.round(v * 3.6);
const windText = w => `${kmh(w.speed)} km/h ${compassPoint(w.from)}${w.id === 'model' ? '' : `, rafales ${kmh(w.gust)}`}`;

function describeWind() {
  const w = chosenWind();
  if (!w) return;
  let advice = 'Conditions volables.', warn = true;
  const off = slopeHere && slopeHere.slope > 0.12
    ? Math.abs(((w.from - slopeHere.downhill) % 360 + 540) % 360 - 180) : 0;
  if (w.speed > 9.5) advice = 'Beaucoup trop fort : en vrai, personne ne vole. Dans le jeu, tu reculeras.';
  else if (w.speed > 7 || w.gust > 9.5) advice = 'Trop fort ou trop rafaleux : en vrai, on resterait au sol.';
  else if (off > 100 && w.speed > 1) advice = 'Vent de dos au décollage : choisis plutôt le départ treuillé.';
  else if (off > 55 && w.speed > 2) advice = 'Vent de travers au décollage.';
  else warn = false;
  $('liveInfo').textContent = `${windText(w)} · ${advice}`;
  $('liveInfo').classList.toggle('warn', warn);
}

async function loadWinds() {
  const live = isLive(), mine = site;
  show('live', live); show('dirLabel', !live); show('help', !live);
  if (!live) return;
  if (windsFor === mine && winds.length && Date.now() - winds.at < 120000) return;
  winds = []; windsFor = mine;
  $('optStation').replaceChildren(); show('optStation', false);
  $('liveInfo').classList.remove('warn');
  $('liveInfo').textContent = 'Lecture des balises…';
  const probe = new Terrain(new THREE.Group(), ...mine.takeoff);
  const altitude = async (lat, lon) => {
    const p = probe.local(lat, lon);
    await probe.prime(p.x, p.z, 1);
    return probe.heightAt(p.x, p.z);
  };
  const loading = realWinds(...mine.takeoff, altitude);
  windsLoading = loading.catch(() => {});
  const list = await loading;
  await probe.prime(0, 0, 150);
  if (windsFor !== mine) return;
  slopeHere = probe.slopeAt(0, 0);
  winds = list; winds.at = Date.now();
  if (!list.length) { $('liveInfo').textContent = 'Vent réel indisponible : vérifie la connexion.'; return; }
  for (const w of list) {
    const o = document.createElement('option');
    o.value = w.id;
    o.textContent = w.id === 'model' ? `Prévision météo ici · ${windText(w)}`
      : `${w.name} · à ${w.km.toFixed(1)} km, ${Math.round(w.alt)} m · ${windText(w)} · il y a ${w.age} min`;
    $('optStation').append(o);
  }
  show('optStation', true);
  describeWind();
}
let windsLoading = null;
$('optWind').onchange = () => {
  try { localStorage.setItem('wind', $('optWind').value); } catch { /* stockage refusé */ }
  loadWinds();
};
$('optStation').onchange = describeWind;
try {
  const saved = localStorage.getItem('wind');
  if (saved && [...$('optWind').options].some(o => o.value === saved)) $('optWind').value = saved;
} catch { /* stockage refusé */ }

// En vol, la balise est relue régulièrement et le vent glisse vers la nouvelle mesure.
let nextRefresh = 0;
function followLiveWind(dt) {
  const live = weather.live;
  if (!live) return;
  const k = 1 - Math.exp(-dt / 12);
  weather.windSpeed += (live.speed - weather.windSpeed) * k;
  weather.windFrom = (weather.windFrom + (((live.from - weather.windFrom) % 360 + 540) % 360 - 180) * k + 360) % 360;
  weather.gustiness += (gustinessOf(live) - weather.gustiness) * k;
  if (live.id === 'model' || performance.now() < nextRefresh) return;
  nextRefresh = performance.now() + 120000;
  const mine = weather;
  refresh(live.id).then(w => { if (w && weather === mine) weather.live = { ...live, ...w }; });
}
const gustinessOf = w => Math.min(0.8, Math.max(0.1, (w.gust - w.speed) / Math.max(w.speed, 1)));

function choose(s) {
  site = s;
  [...$('sites').children].forEach(c => c.classList.toggle('on', c.dataset.id === s.id));
  loadWinds();
}
SITES.forEach(s => {
  const b = document.createElement('button');
  b.innerHTML = `<b>${s.name}</b><small>${s.region}</small>`;
  b.dataset.id = s.id;
  b.onclick = () => { choose(s); $('optStart').value = 'foot'; };
  $('sites').append(b);
});

// ---------- Site libre ----------
const compass = d => ['le nord', 'le nord-est', 'l\'est', 'le sud-est', 'le sud', 'le sud-ouest', 'l\'ouest', 'le nord-ouest'][Math.round(d / 45) % 8];
let custom = null, picked = null;
try { custom = JSON.parse(localStorage.getItem('site')); } catch { /* premier lancement */ }
const pickButton = document.createElement('button');
pickButton.dataset.id = 'custom';
$('sites').append(pickButton);
function labelCustom() {
  pickButton.innerHTML = '<b>📍 N\'importe où…</b><small></small>';
  pickButton.lastChild.textContent = custom ? `Dernier : ${custom.name}` : 'Choisir sur la carte';
}
labelCustom();
choose(site);

let map = null, placeName = '';
async function inspect(lat, lon) {
  const mine = picked = { lat, lon };
  show('pickOk', false);
  $('pickText').textContent = 'Lecture du relief…';
  const probe = new Terrain(new THREE.Group(), lat, lon);
  await probe.prime(0, 0, 150);
  if (picked !== mine) return;
  if (!probe.dems.size) { $('pickText').textContent = 'Relief indisponible : vérifie la connexion, puis touche de nouveau la carte.'; return; }
  const { slope, downhill } = probe.slopeAt(0, 0), degrees = Math.round(Math.atan(slope) * 180 / Math.PI);
  mine.flat = slope < 0.12;
  mine.name = placeName || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  map.arrow(mine.flat ? null : downhill);
  $('pickText').textContent = `${Math.round(probe.heightAt(0, 0))} m · ` + (mine.flat
    ? `pente ${degrees}° : trop plat pour courir, départ treuillé`
    : `pente ${degrees}° vers ${compass(downhill)}` + (slope > 1 ? ' : très raide' : ' : décollage à pied possible'));
  show('pickOk', true);
}
pickButton.onclick = () => {
  screen('picker');
  map ??= new PickMap($('map'), (lat, lon) => { placeName = ''; inspect(lat, lon); });
  if (custom && !map.pin) {
    map.go(custom.takeoff[0], custom.takeoff[1], 13);
    map.setPin(...custom.takeoff);
    placeName = custom.name;
    inspect(...custom.takeoff);
  }
  map.draw();
};
$('pickBack').onclick = () => screen('menu');
$('zoomIn').onclick = () => map.zoomAt(innerWidth / 2, innerHeight / 2, 1);
$('zoomOut').onclick = () => map.zoomAt(innerWidth / 2, innerHeight / 2, -1);
$('layer').onclick = () => {
  const photo = map.layer !== 'photo';
  map.setLayer(photo ? 'photo' : 'carte');
  $('layer').textContent = photo ? 'CARTE' : 'PHOTO';
};
$('search').onsubmit = async e => {
  e.preventDefault();
  const q = $('query').value.trim();
  if (!q) return;
  $('query').blur();
  $('pickText').textContent = 'Recherche…';
  show('pickOk', false);
  try {
    const found = (await (await fetch(`search?q=${encodeURIComponent(q)}`)).json())[0];
    if (!found) { $('pickText').textContent = `« ${q} » introuvable.`; return; }
    const lat = +found.lat, lon = +found.lon;
    placeName = found.name || q;
    map.go(lat, lon, 14);
    map.setPin(lat, lon);
    inspect(lat, lon);
  } catch { $('pickText').textContent = 'Recherche impossible : vérifie la connexion.'; }
};
$('pickOk').onclick = () => {
  custom = { id: 'custom', name: picked.name, takeoff: [picked.lat, picked.lon], landing: null, windFrom: null };
  try { localStorage.setItem('site', JSON.stringify(custom)); } catch { /* stockage refusé */ }
  $('optStart').value = picked.flat ? 'tow' : 'foot';
  labelCustom();
  choose(custom);
  screen('menu');
};

function screen(name) {
  state = name;
  document.activeElement?.blur();     // sinon la barre d'espace rejouerait le dernier bouton
  for (const id of ['menu', 'picker', 'simu', 'loading', 'paused', 'result']) show(id, id === name);
  show('hud', name === 'flying' || name === 'paused');
  if (name !== 'flying') { input.left = input.right = 0; input.shift = null; input.go = false; audio?.ctx.suspend(); }
  else audio?.ctx.resume();
}

// Sur ordinateur : relief et photos fins plus loin.
const fine = () => $('optQuality').value === 'high';
const detail = () => (fine() ? (DESKTOP ? 1.9 : 1.6) : 1.3);
show('simuOpen', DESKTOP); show('keysHelp', DESKTOP);
$('full').onclick = fullscreen;
if (DESKTOP) {
  $('touchHelp').textContent = '';
  new EventSource('alive');             // le programme s'arrête quand cette connexion se ferme
}
$('optQuality').value = DESKTOP ? 'high' : 'normal';
try { $('optQuality').value = localStorage.getItem('quality') ?? $('optQuality').value; } catch { /* stockage refusé */ }
$('optQuality').onchange = () => { try { localStorage.setItem('quality', $('optQuality').value); } catch { /* stockage refusé */ } };

// Vue « Air » : montre les ascendances, les descentes et les rotors.
let airOn = false, rotorAhead = false;
function setAir(on) {
  airOn = on;
  $('air').classList.toggle('on', on);
  $('optAir').checked = on;
  show('legend', on);
  airView?.show(on);
  try { localStorage.setItem('air', on ? '1' : ''); } catch { /* stockage refusé */ }
}
try { setAir(!!localStorage.getItem('air')); } catch { /* stockage refusé */ }
$('air').onclick = () => setAir(!airOn);
$('optAir').onchange = () => setAir($('optAir').checked);

async function start() {
  const mine = ++session;
  screen('loading');
  startAudio();
  $('loadingText').textContent = 'Connexion internet nécessaire.';
  terrain?.dispose();
  terrain = null;
  pilot = null;
  const photos = await photosFor(...site.takeoff);
  if (mine !== session) return;
  $('photoCredit').textContent = `Photos : ${photos.credit}`;
  quality.fine = fine();
  terrain = new Terrain(scene, ...site.takeoff, photos, fine() ? 19 : 18, forest);
  forest.attach(scene, fine() ? 150 : 85, fine() ? 900 : 260);
  grass?.dispose();
  grass = fine() ? new Grass(scene, DESKTOP ? 130 : 90, 0.7) : new Grass(scene, 52, 0.85);
  buildings?.dispose();
  buildings = new Buildings(scene, terrain, quality.fine);
  airView?.dispose();
  airView = quality.fine ? new AirView(scene, 80, 72) : new AirView(scene, 44, 60);
  glider.visible = false;
  cloudKey = ''; clouds.clear();
  const took = terrain;
  await took.prime(0, 0);
  if (mine !== session) return;
  if (!terrain.heightAt(0, 0) && !terrain.dems.size) {
    $('loadingText').textContent = 'Impossible de charger le relief. Vérifie la connexion, puis réessaie.';
    return;
  }

  // Face à la pente s'il y en a une, sinon face au vent.
  const { slope, downhill } = height(0, 0) ? terrain.slopeAt(0, 0) : { slope: 0, downhill: 270 };
  let live = null;
  if (isLive()) {
    loadWinds();
    await windsLoading;
    if (mine !== session) return;
    live = chosenWind() ?? winds[0];
    if (!live) {
      $('loadingText').textContent = 'Vent réel indisponible. Reviens au menu et choisis un vent réglé à la main.';
      return;
    }
  }
  nextRefresh = performance.now() + 120000;
  $('windCredit').textContent = !live ? '' : live.id === 'model' ? 'Vent : prévision MET Norway · '
    : `Vent réel : ${live.name} © contributeurs openwindmap.org · `;
  $('windName').textContent = live ? 'VENT RÉEL' : 'VENT';
  const windFrom = live ? live.from : $('optDir').value ? +$('optDir').value : site.windFrom ?? downhill;
  const heading = (slope > 0.1 ? downhill : windFrom) * Math.PI / 180;
  const dir = headingVector(heading);
  const x = 0, z = 0;
  await terrain.prime(x, z, 1500);
  if (mine !== session) return;
  terrain.clearings = [0, 40, 80].map(d => ({ x: dir.x * d, z: dir.z * d, r: 32 }));

  const ground = height(x, z);
  weather = {
    live, windFrom, windSpeed: live ? live.speed : +$('optWind').value, gustiness: live ? gustinessOf(live) : 0.15, thermal: +$('optThermal').value,
    ceiling: Math.max(ground + 900, 1200), seed: (Math.random() * 1000) | 0,
  };
  const onFoot = $('optStart').value === 'foot';
  launch = onFoot ? createLaunch() : null;
  sinceLift = 99; perch = null; hand.left = hand.right = 0;
  pilot = createPilot(x, ground + (onFoot ? 1 : 300), z, heading);
  if (onFoot) { pilot.speed = 0; pilot.vy = 0; }
  target = site.landing ? terrain.local(...site.landing) : null;
  stats = { time: 0, maxAlt: pilot.y, distance: 0, x: pilot.x, z: pilot.z };
  camDir.set(dir.x, 0, dir.z);
  camera.position.set(x - dir.x * 16, pilot.y + 6, z - dir.z * 16);
  input.accel = 0;
  input.ears = false;
  $('accel').classList.remove('on');
  $('ears').classList.remove('on');
  show('targetLabel', !!target); show('targetBox', !!target);
  terrain.update(x, z, detail());
  waiting = performance.now();
  airView.show(airOn);
}

let began = 0, waiting = 0;
function begin() {
  began = performance.now();
  if (simuNow) cameraMode = 1;          // en sellette, on voit par les yeux du pilote
  glider.visible = true;
  screen('flying');
}

// ---------- Accrochage dans un arbre ----------
let perch = null;
/** Le pilote ou le milieu de la voile entre dans un houppier ; un bout d'aile qui touche se ferme. */
function touchTrees() {
  if (sinceLift < 2 || pilot.y > height(pilot.x, pilot.z) + 45) return;
  const wing = wingAt.set(0, 7 - PIVOT, 0).applyQuaternion(glider.quaternion), x = pilot.x, y = pilot.y, z = pilot.z;
  const top = [x + wing.x, y + 7, z + wing.z];
  const tree = terrain.treeAt(x, y, z) ?? (pilot.reserve ? null : terrain.treeAt(...top));
  if (tree) {
    const hard = pilot.vy < -6 || pilot.spin || pilot.stalled;
    let dx = x - tree.x, dz = z - tree.z;
    const d = Math.hypot(dx, dz) || 1, out = Math.min(5.5, tree.h * 0.37 + 0.6);
    dx /= d; dz /= d;
    perch = { t: 0, hard, from: { x, y, z }, to: { x: tree.x + dx * out, z: tree.z + dz * out } };
    perch.to.y = Math.max(height(perch.to.x, perch.to.z) + 1.3, tree.y + tree.h - 6.2);   // la voile reste sur la cime
    return;
  }
  if (pilot.collapse || pilot.reserve) return;
  for (const side of [-1, 1]) {
    if (terrain.treeAt(top[0] + Math.cos(pilot.heading) * 4.6 * side, top[1] - 1.2, top[2] + Math.sin(pilot.heading) * 4.6 * side)) {
      pilot.collapse = side; pilot.collapseTime = 1.5;
    }
  }
}
/** Suspendu sous la voile accrochée : arrivée freinée par les branches, puis balancement qui s'éteint. */
function hang(dt) {
  perch.t += dt;
  const k = 1 - Math.exp(-3.2 * perch.t), swing = Math.exp(-0.9 * perch.t) * Math.sin(perch.t * 2.6);
  for (const a of ['x', 'y', 'z']) pilot[a] = perch.from[a] + (perch.to[a] - perch.from[a]) * k;
  pilot.vx = pilot.vy = pilot.vz = pilot.speed = 0;
  pilot.bank = 0.22 * swing; pilot.pitch = -0.3 * swing;
  if (perch.t > 4.5) {
    finish(perch.hard
      ? { grade: 'crash', title: 'Choc dans les arbres', text: 'Trop vite dans les branches. Si l\'arbre est inévitable : ailes à plat, face au vent, jambes serrées, bras devant le visage.' }
      : { grade: 'tree', title: 'Perché !', text: 'Accroché dans un arbre. En vrai : ne te détache pas, assure-toi au tronc si tu peux, et appelle le 112. On ne descend jamais seul.' });
  }
}

function finish(hit = null) {
  const g = height(pilot.x, pilot.z), D = 15;
  const slope = Math.hypot(height(pilot.x + D, pilot.z) - height(pilot.x - D, pilot.z),
    height(pilot.x, pilot.z + D) - height(pilot.x, pilot.z - D)) / (2 * D);
  const water = slope < 0.01 && isWater();
  const r = hit ?? judgeLanding(pilot, slope, water);
  if (!hit) pilot.y = g;
  screen('result');
  $('resultTitle').textContent = r.title;
  $('resultText').textContent = r.text;
  let line = `Temps de vol ${Math.floor(stats.time / 60)} min ${Math.floor(stats.time % 60)} s · ` +
    `altitude max ${Math.round(stats.maxAlt)} m · ${(stats.distance / 1000).toFixed(1)} km parcourus`;
  if (target && !hit && r.grade !== 'crash' && !water) {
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

const LAUNCH_HELP = () => launch.failed ? 'La voile t\'a dépassé : un peu de frein quand elle arrive au-dessus'
  : launch.up ? (launch.run < 1 ? 'Voile au-dessus : COURS !' : launch.run > 5.5 && launch.stuck > 4 ? 'Pas assez de vitesse : cherche la pente, face au vent' : 'Cours, cours, cours !')
    : launch.wing > 0.05 ? 'La voile monte : continue'
      : 'Oriente-toi avec la sellette, puis maintiens ' + (DESKTOP ? 'ESPACE' : 'GONFLER');

let messageText = '', soaring = 0;
function hud(air, agl) {
  show('go', !!launch);
  if (launch) $('go').textContent = (launch.up ? 'COURIR' : 'GONFLER') + (DESKTOP ? ' (espace)' : '');
  $('alt').textContent = Math.round(pilot.y);
  $('agl').textContent = Math.round(agl);
  $('vario').textContent = (pilot.vy > 0 ? '+' : '') + pilot.vy.toFixed(1);
  $('varioBox').style.color = pilot.vy > 0.1 ? '#5dff8f' : pilot.vy < -2.5 ? '#ff6b5d' : '#fff';
  $('speed').textContent = Math.round(Math.hypot(pilot.vx, pilot.vz) * 3.6);
  $('wind').textContent = Math.round(Math.hypot(air.wx, air.wz) * 3.6);
  soaring = !launch && air.ridge > 0.9 && pilot.vy > -0.3 ? Math.min(3, soaring + 0.02) : Math.max(0, soaring - 0.02);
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
  $('shift').style.setProperty('--s', c.shift);
  const low = Math.min(c.left, c.right);
  const text = perch ? 'Accroché dans un arbre !' : launch ? LAUNCH_HELP()
    : pilot.reserve ? 'Parachute de secours ouvert'
    : pilot.stalled ? 'DÉCROCHAGE : remonte les mains !'
    : pilot.spin ? `VRILLE : relève la main ${pilot.spin < 0 ? 'gauche' : 'droite'} !`
    : pilot.front ? 'FERMETURE FRONTALE'
    : pilot.surge > 0 ? 'ABATTÉE : un coup de frein pour temporiser !'
    : pilot.collapse ? `FERMETURE à ${pilot.collapse < 0 ? 'gauche' : 'droite'} : freine de ce côté !`
    : pilot.spiral > 0.55 ? 'SPIRALE ENGAGÉE : relâche doucement'
    : low > 0.7 && agl > 5 ? 'Vitesse très basse : risque de décrochage'
    : sinceLift < 4 ? 'Tu voles ! Bras hauts pour prendre de la vitesse'
    : agl < 25 ? 'Prépare l\'arrondi'
    : air.wake > 0.35 && air.turbulence > 0.25 ? 'SOUS LE VENT : rotor, éloigne-toi du relief'
    : airOn && rotorAhead ? 'ROTOR devant toi : change de direction'
    : air.turbulence > 0.5 ? 'Turbulences'
    : soaring > 1 ? 'Soaring : le vent de pente te porte'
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
  if (launch || grounded > 0) {       // au sol : plus près du pilote, la voile au premier plan
    const k = launch ? 1 : grounded;
    const flying = new THREE.Vector3(p.x, p.y + 10.8, p.z).addScaledVector(camDir, -12);
    const near = new THREE.Vector3(p.x, p.y + 6.5, p.z).addScaledVector(camDir, -13.5);
    near.addScaledVector(new THREE.Vector3(-camDir.z, 0, camDir.x), 4.5);
    near.y = Math.max(near.y, height(near.x, near.z) + 4);
    camera.position.lerpVectors(flying, near, k);
    const ahead = 30 - 26 * k;
    camera.lookAt(p.x + camDir.x * ahead, p.y - 4 + 5 * k, p.z + camDir.z * ahead);
    return;
  }
  const back = cameraMode === 2 ? 45 : 12;
  const want = new THREE.Vector3(p.x, p.y + 6 + back * 0.4, p.z).addScaledVector(camDir, -back);
  want.y = Math.max(want.y, height(want.x, want.z) + 3, buildings.topAt(want.x, want.z) + 3);
  camera.position.copy(want);
  camera.lookAt(p.x + camDir.x * 30, p.y - 4, p.z + camDir.z * 30);
}

/** Ombres de la voile, du pilote et des nuages ; herbe autour du pilote. */
const wingAt = new THREE.Vector3();
function updateLight(dt) {
  const agl = pilot.y - height(pilot.x, pilot.z), up = launch ? launch.wing : 1;
  wingAt.set(0, 7, 0).applyQuaternion(glider.quaternion).add(glider.position);
  shared.uWing.value.set(wingAt.x, wingAt.y, wingAt.z, pilot.reserve ? 0 : 0.8 * Math.max(0, up * 2 - 1));
  shared.uAxis.value.set(Math.cos(pilot.heading), Math.sin(pilot.heading));
  shared.uPilot.value.copy(glider.position);
  const wind = windVector(weather.windFrom, weather.windSpeed);
  shared.uDrift.value.x += wind.x * dt; shared.uDrift.value.y += wind.z * dt;
  shared.uCover.value = weather.thermal ? 1 : 0;
  const d = headingVector(pilot.heading);
  grass.lay.value.set(pilot.x - d.x * 7, 0, pilot.z - d.z * 7, launch ? 1 - up : 0);
  grass.update(terrain, pilot.x, pilot.z, agl);
}

// Résolution adaptée à l'appareil : elle baisse si l'image saccade, remonte si tout va bien.
const FULL = renderer.getPixelRatio();
let scale = 1, slow = 0, quick = 0, patience = 15000;
const adaptive = !location.search.includes('net');
function adapt(ms) {
  if (!adaptive || state !== 'flying' || ms > 400) return;
  slow = ms > 38 ? slow + ms : Math.max(0, slow - ms * 2);
  quick = ms < 18 ? quick + ms : 0;
  const next = slow > 1500 ? Math.max(0.7, scale - 0.15) : quick > patience ? Math.min(1, scale + 0.15) : scale;
  if (slow > 1500) patience *= 2;       // évite les allers-retours
  if (slow > 1500 || quick > patience) slow = quick = 0;
  if (next === scale) return;
  scale = next;
  renderer.setPixelRatio(FULL * scale);
}

const PIVOT = 4.5;
let grounded = 0;      // 1 au sol, puis revient à 0 pour fondre la caméra après l'envol
let last = performance.now(), terrainTimer = 0;
function frame(now) {
  adapt(now - last);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  readPad();

  if (terrain && pilot && state !== 'menu') {
    terrainTimer -= dt;
    if (terrainTimer <= 0) { terrainTimer = 0.25; 
      terrain.update(pilot.x, pilot.z, detail());
      forest.update(terrain, camera, detail());
      // Le relief d'abord, mais les bâtiments n'attendent pas plus de quelques secondes.
      if (state === 'flying') { const calm = terrain.busy < 10; if (calm || now - began > 6000) buildings.update(pilot.x, pilot.z, calm ? 2 : 1); }
      // Où sera le pilote dans 8 secondes ?
      rotorAhead = airOn && !launch && state === 'flying'
        && meanAir(pilot.x + pilot.vx * 8, pilot.y + pilot.vy * 8, pilot.z + pilot.vz * 8, weather, height).wake > 0.35;
    }
  }
  if (state === 'loading' && pilot && terrain) {
    // On part dès que le sol est net ici ; le reste du paysage continue d'arriver.
    const sharp = terrain.shownAt(pilot.x, pilot.z);
    const done = terrain.ready && (terrain.busy < 12 || sharp >= 17 || (sharp >= 14 && now - waiting > 15000));
    $('loadingText').textContent = terrain.failures > 5 && !terrain.ready
      ? 'Le réseau répond mal, nouvelle tentative…' : `${terrain.photos} photos aériennes chargées`;
    if (done) begin();
  }
  if (state === 'flying') {
    updateHands(dt);
    followLiveWind(dt);
    const air = airAt(pilot.x, pilot.y, pilot.z, pilot.t, weather, height, pilot.heading);
    const c = controls();
    const px = pilot.x, pz = pilot.z;
    let incline = 0;
    if (launch) {
      const d = headingVector(pilot.heading);
      incline = (height(px - d.x * 6, pz - d.z * 6) - height(px + d.x * 6, pz + d.z * 6)) / 12;
      if (stepLaunch(pilot, launch, c, air, incline, dt)) { launch = null; sinceLift = 0; }
      else {
        launch.stuck = launch.up && launch.run > 5.5 ? (launch.stuck ?? 0) + dt : 0;
        pilot.y = height(pilot.x, pilot.z) + 1;
      }
    } else if (perch) hang(dt);
    else {
      step(pilot, c, air, dt);
      touchTrees();
      sinceLift += dt;
      stats.time += dt;
      stats.distance += Math.hypot(pilot.x - px, pilot.z - pz);
    }
    grounded = launch ? 1 : Math.max(0, grounded - dt / 2.5);
    stats.maxAlt = Math.max(stats.maxAlt, pilot.y);
    const agl = pilot.y - height(pilot.x, pilot.z) - 1;
    const pace = launch ? launch.run : 0;
    stride += pace * 1.9 * dt;
    glider.userData.pose({
      ...c, collapse: pilot.collapse, reserve: pilot.reserve, ears: pilot.ears, front: pilot.front,
      stall: pilot.stalled || !!perch, spin: pilot.spin, pitch: pilot.pitch,
      legs: !!launch || agl < 18, stride, effort: Math.min(1, pace / 5),
      lay: launch ? 1 - launch.wing : 0, slope: incline,
    });
    hud(air, Math.max(0, agl));
    updateAudio(dt);
    updateClouds();
    if (!launch && !perch && sinceLift > 1 && pilot.y - 1 < buildings.topAt(pilot.x, pilot.z)) {
      finish({ grade: 'crash', title: 'Collision', text: 'Tu as touché un bâtiment. Garde de la marge et choisis un terrain dégagé.' });
    }
    else if (!launch && !perch && state === 'flying' && agl <= 0) {
      const speed = Math.hypot(pilot.vx, pilot.vz);
      if (sinceLift < 6 && pilot.vy > -4 && !pilot.reserve) {   // simple rebond : on continue à courir
        launch = { ...createLaunch(), wing: 1, up: true, run: Math.min(speed, 8) };
        pilot.pitch = 0; pilot.pitchRate = 0;
        pilot.y = height(pilot.x, pilot.z) + 1;
      } else finish();
    }
  }
  if (pilot && state !== 'loading' && state !== 'menu') {
    // L'ensemble bascule autour d'un point situé sous la voile : le pilote balance.
    glider.rotation.set(launch ? 0 : pilot.pitch * 0.6, -pilot.heading, -pilot.bank, 'YXZ');
    const swing = new THREE.Vector3(0, PIVOT, 0).applyQuaternion(glider.quaternion);
    glider.position.set(pilot.x, pilot.y + PIVOT, pilot.z).sub(swing);
    updateCamera(dt);
    updateLight(dt);
    if (state === 'flying') airView.update(pilot, weather, height);
  }
  shared.uTime.value = now / 1000;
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
$('reserve').onclick = () => { if (state === 'flying' && !launch) pilot.reserve = true; };
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'flying') screen('paused'); });
// Bouton retour d'Android : renvoie false quand l'application peut se fermer.
window.onBack = () => {
  if (state === 'menu') return false;
  if (state === 'simu') { $('simuBack').click(); return true; }
  if (state === 'picker') { screen('menu'); return true; }
  if (state === 'flying') screen('paused'); else menu();
  return true;
};
window.game = { get launch() { return launch; }, get state() { return state; }, get pilot() { return pilot; }, get terrain() { return terrain; }, get weather() { return weather; }, get buildings() { return buildings; }, get airView() { return airView; }, get perch() { return perch; }, get forest() { return forest; }, renderer };
requestAnimationFrame(frame);
