// Modèle de vol et aérologie. Aucune dépendance au rendu : testable avec Node.
// Repère local en mètres : x vers l'est, z vers le sud, y = altitude.
const G = 9.81;
export const TRIM = 10.5;          // vitesse air bras hauts, m/s (38 km/h)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const approach = (v, target, rate, dt) => v + (target - v) * (1 - Math.exp(-rate * dt));

/** Vecteur vitesse du vent à partir de sa provenance (0 = nord, 90 = est). */
export function windVector(fromDeg, speed) {
  const a = fromDeg * Math.PI / 180;
  return { x: -Math.sin(a) * speed, z: Math.cos(a) * speed };
}
/** Vecteur unitaire d'un cap (0 = nord, sens horaire). */
export const headingVector = h => ({ x: Math.sin(h), z: -Math.cos(h) });

export function createPilot(x, y, z, heading) {
  return {
    x, y, z, heading, speed: TRIM, bank: 0, vy: -1.1, vx: 0, vz: 0,
    stallTime: 0, stalled: false, collapse: 0, collapseTime: 0, reserve: false,
    brake: 0, flare: 0, t: 0,
  };
}

/** Polaire en air calme : vitesse et taux de chute selon le frein et l'accélérateur. */
export function polar(brake, accel) {
  if (accel > 0.01 && brake < 0.2) return { speed: TRIM + 3.8 * accel, sink: 1.1 + 0.9 * accel * accel };
  const speed = TRIM - 4.3 * brake;
  const sink = brake < 0.5 ? 1.1 - 0.2 * (brake / 0.5) : 0.9 + 0.9 * ((brake - 0.5) / 0.5) ** 2;
  return { speed, sink };
}

/**
 * Avance le vol d'un pas.
 * input: { left, right, accel } entre 0 et 1.
 * air: { wx, wz, lift, turbulence } air autour du pilote.
 */
export function step(p, input, air, dt, random = Math.random) {
  const left = clamp(input.left || 0, 0, 1), right = clamp(input.right || 0, 0, 1);
  const accel = clamp(input.accel || 0, 0, 1);
  const sym = Math.min(left, right), mean = (left + right) / 2;
  p.t += dt;

  // Arrondi : tirer vite sur les freins convertit la vitesse en portance.
  const rate = (mean - p.brake) / dt;
  p.brake = mean;
  if (rate > 0.3 && !p.stalled) p.flare = Math.min(1.2, p.flare + rate * dt * 1.6 * (p.speed / TRIM));
  p.flare = approach(p.flare, 0, 0.7, dt);

  // Décrochage : les deux freins à fond trop longtemps.
  p.stallTime = sym > 0.93 ? p.stallTime + dt : 0;
  if (p.stallTime > 2) p.stalled = true;
  if (p.stalled && sym < 0.4) { p.stalled = false; p.flare = 0; p.speed = 6; }

  // Fermeture asymétrique en air turbulent. Freiner du côté ouvert opposé ne suffit pas :
  // on pompe le côté fermé pour rouvrir plus vite.
  if (!p.collapse && !p.reserve && air.turbulence > 0.45 && random() < (air.turbulence - 0.45) * 0.25 * dt) {
    p.collapse = random() < 0.5 ? -1 : 1;
    p.collapseTime = 3.5;
  }
  if (p.collapse) {
    const pump = p.collapse < 0 ? left : right;
    p.collapseTime -= dt * (1 + 2.5 * pump);
    if (p.collapseTime <= 0) p.collapse = 0;
  }

  let { speed, sink } = polar(sym, accel);
  let bankTarget = clamp((right - left) * 0.75, -0.75, 0.75);
  if (p.collapse) { bankTarget += p.collapse * 0.35; sink += 2.2; speed -= 1.5; }
  if (p.stalled) { speed = 2.5; sink = 7; bankTarget = 0; }

  if (p.reserve) {
    speed = 1; sink = 5.5; bankTarget = 0; p.collapse = 0; p.stalled = false;
  }
  p.bank = approach(p.bank, bankTarget, 2.2, dt);
  p.speed = approach(p.speed, speed, 1.4, dt);

  const cos = Math.cos(p.bank);
  const turn = p.reserve ? 0 : G * Math.tan(p.bank) / Math.max(p.speed, 6);
  p.heading = (p.heading + turn * dt + 2 * Math.PI) % (2 * Math.PI);
  sink /= Math.pow(cos, 1.5);

  const flareLift = Math.min(p.flare, 1) * 1.3;
  p.vy = approach(p.vy, air.lift - sink + flareLift, 2.5, dt);
  const forward = Math.max(0, p.speed - Math.min(p.flare, 1) * 3.5);
  const dir = headingVector(p.heading);
  p.vx = dir.x * forward + air.wx;
  p.vz = dir.z * forward + air.wz;
  p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
  return p;
}

const hash = (a, b, s) => {
  const v = Math.sin(a * 127.1 + b * 311.7 + s * 74.7) * 43758.5453;
  return v - Math.floor(v);
};

const CELL = 650;
/** Thermique éventuel d'une case de la grille (déterministe pour une graine donnée). */
export function thermalInCell(i, j, weather) {
  if (hash(i, j, weather.seed) > 0.45) return null;
  return {
    x: (i + 0.2 + 0.6 * hash(i, j, weather.seed + 1)) * CELL,
    z: (j + 0.2 + 0.6 * hash(i, j, weather.seed + 2)) * CELL,
    radius: 90 + 110 * hash(i, j, weather.seed + 3),
    strength: weather.thermal * (0.55 + 0.9 * hash(i, j, weather.seed + 4)),
  };
}

/** Ascendance thermique en un point ; les colonnes dérivent avec le vent en montant. */
export function thermalLift(x, y, z, ground, weather, wind) {
  if (!weather.thermal || y > weather.ceiling) return 0;
  const agl = Math.max(0, y - ground);
  const drift = agl / 3;
  const sx = x - wind.x * drift * 0.6, sz = z - wind.z * drift * 0.6;
  const ci = Math.floor(sx / CELL), cj = Math.floor(sz / CELL);
  const fade = clamp(agl / 80, 0, 1) * clamp((weather.ceiling - y) / 150, 0, 1);
  let lift = 0;
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const t = thermalInCell(i, j, weather);
    if (!t) continue;
    const d = Math.hypot(sx - t.x, sz - t.z) / t.radius;
    if (d < 2.2) lift += t.strength * (Math.exp(-d * d * 1.4) - 0.12 * Math.exp(-((d - 1.5) ** 2) * 4));
  }
  return lift * fade;
}

/**
 * Air au point donné : vent, ascendance (thermique + pente) et turbulence.
 * heightAt(x, z) renvoie l'altitude du sol en mètres.
 */
export function airAt(x, y, z, t, weather, heightAt) {
  const wind = windVector(weather.windFrom, weather.windSpeed);
  const ground = heightAt(x, z);
  const agl = Math.max(0, y - ground);
  const D = 90;
  // La pente est mesurée un peu en amont du vent, là où l'air a commencé à monter.
  const ux = x - wind.x * 8, uz = z - wind.z * 8;
  const gx = (heightAt(ux + D, uz) - heightAt(ux - D, uz)) / (2 * D);
  const gz = (heightAt(ux, uz + D) - heightAt(ux, uz - D)) / (2 * D);
  const slope = wind.x * gx + wind.z * gz;            // > 0 : au vent, < 0 : sous le vent
  const ridge = clamp(slope * 1.1, -4, 4) * Math.exp(-agl / 220);
  const lee = clamp(-slope / 2, 0, 1) * Math.exp(-agl / 300);
  const gust = Math.sin(t * 1.7 + x / 37) * Math.sin(t * 0.9 + z / 53);
  const thermal = thermalLift(x, y, z, ground, weather, wind);
  const turbulence = clamp(lee * 1.4 + (weather.windSpeed > 7 ? 0.15 : 0) + Math.max(0, thermal - 2.5) * 0.12, 0, 1);
  return {
    wx: wind.x * (1 + 0.15 * gust),
    wz: wind.z * (1 + 0.15 * gust),
    lift: ridge + thermal + gust * (0.15 + turbulence * 1.2),
    turbulence,
  };
}

/** Juge le contact avec le sol. */
export function judgeLanding(p, slope, water) {
  if (water) return { grade: 'water', title: 'Amerrissage', text: 'Tu as fini dans l\'eau.' };
  const ground = Math.hypot(p.vx, p.vz), sink = -p.vy;
  if (p.reserve) return { grade: 'reserve', title: 'Posé sous secours', text: 'Entier, c\'est l\'essentiel.' };
  if (sink > 3.5 || Math.abs(p.bank) > 0.45 || p.stalled || slope > 0.9 || (slope > 0.45 && ground > 7)) {
    return { grade: 'crash', title: 'Crash', text: 'Arrive les ailes à plat, face au vent, et freine à fond au dernier moment.' };
  }
  if (sink > 1.8 || ground > 6) {
    return { grade: 'hard', title: 'Posé brutal', text: 'Pense à l\'arrondi : les deux freins, vers 2 m du sol.' };
  }
  return { grade: 'good', title: 'Beau posé !', text: 'Arrondi propre, sur tes deux pieds.' };
}
