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
    x, y, z, heading, speed: TRIM, bank: 0, bankRate: 0, vy: -1.1, vx: 0, vz: 0,
    pitch: 0, pitchRate: 0,          // tangage de la voile : + en arrière, - abattée
    left: 0, right: 0, accel: 0, flare: 0, t: 0,
    stalled: false, stallTime: 0, stalledFor: 0,
    spin: 0, spinTime: 0, spiral: 0,
    collapse: 0, collapseTime: 0, front: 0, surge: 0, ears: 0, reserve: false,
  };
}

/** Polaire en air calme : vitesse et taux de chute selon le frein et l'accélérateur. */
export function polar(brake, accel) {
  if (accel > 0.01 && brake < 0.2) return { speed: TRIM + 3.8 * accel, sink: 1.1 + 0.9 * accel * accel };
  const speed = TRIM - 4.3 * brake;
  const sink = brake < 0.5 ? 1.1 - 0.2 * (brake / 0.5) : 0.9 + 0.9 * ((brake - 0.5) / 0.5) ** 2;
  return { speed, sink };
}

export const STALL_BRAKE = 0.82;   // au-delà, la voile finit par décrocher

/** Abattée : la voile plonge devant le pilote à la sortie d'un décrochage. */
function dive(p, strength) {
  p.pitch = -strength;
  p.pitchRate = 0;
  p.surge = 1.6;
}

/**
 * Avance le vol d'un pas.
 * input: { left, right, accel } entre 0 et 1, ears : booléen.
 * air: { wx, wz, lift, turbulence } air autour du pilote.
 */
export function step(p, input, air, dt, random = Math.random) {
  const left = clamp(input.left || 0, 0, 1), right = clamp(input.right || 0, 0, 1);
  const accel = clamp(input.accel || 0, 0, 1);
  const sym = Math.min(left, right), mean = (left + right) / 2, diff = right - left;
  p.t += dt;

  // Tangage : le pilote est un pendule sous la voile. Freiner la cabre, relâcher la fait
  // plonger ; entrer dans une ascendance la retient en arrière, en sortir la fait avancer.
  const rate = (mean - p.left / 2 - p.right / 2) / dt;
  p.pitchRate += (mean - (p.left + p.right) / 2) * 1.5 - (accel - p.accel) * 0.7;
  p.left = left; p.right = right; p.accel = accel;
  if (p.lastLift !== undefined) p.pitchRate += clamp(air.lift - p.lastLift, -0.4, 0.4) * 0.3;
  p.lastLift = air.lift;
  const rough = air.turbulence || 0;
  const rest = 0.1 * sym - 0.13 * accel;
  p.pitchRate += (3.6 * (rest - p.pitch) - 2 * (0.13 + 0.45 * mean) * 1.9 * p.pitchRate
    + rough * 1.6 * Math.sin(p.t * 2.3) * Math.sin(p.t * 0.83)) * dt;
  p.pitch = clamp(p.pitch + p.pitchRate * dt, -1, 0.9);

  // Arrondi : tirer vite sur les freins convertit la vitesse en portance.
  if (rate > 0.3 && !p.stalled && !p.spin) p.flare = Math.min(1.2, p.flare + rate * dt * 1.6 * (p.speed / TRIM));
  p.flare = approach(p.flare, 0, 0.7, dt);

  // Décrochage complet : les deux freins bas.
  if (!p.reserve) {
    if (!p.stalled && sym > STALL_BRAKE) p.stallTime += dt * (0.5 + (sym - STALL_BRAKE) / (1 - STALL_BRAKE));
    else if (!p.stalled) p.stallTime = Math.max(0, p.stallTime - dt * 2);
    if (p.stallTime > 1.8 && !p.stalled) { p.stalled = true; p.spin = 0; p.pitch = 0.6; p.flare = 0; }
    if (p.stalled) {
      p.stalledFor += dt;
      if (sym < 0.45) { p.stalled = false; p.stallTime = 0; p.stalledFor = 0; p.speed = 6; dive(p, 0.75); }
    }

    // Vrille : un seul frein enfoncé à fond.
    const deep = left > 0.85 && right < 0.55 ? -1 : right > 0.85 && left < 0.55 ? 1 : 0;
    if (!p.spin && !p.stalled) {
      p.spinTime = deep ? p.spinTime + dt : 0;
      if (p.spinTime > 1.1) { p.spin = deep; p.spiral = 0; }
    } else if (p.spin) {
      if ((p.spin < 0 ? left : right) < 0.5) { p.spin = 0; p.spinTime = 0; p.speed = 6; dive(p, 0.55); }
    }
  }

  // Sortie d'abattée : sans un coup de frein pour temporiser, l'avant ferme.
  if (p.surge > 0) {
    p.surge -= dt;
    if (mean > 0.2 && mean < 0.75) { p.surge = 0; p.pitchRate *= 0.3; p.pitch *= 0.5; }
    else if (p.surge <= 0) p.front = 1.6;
  }

  // Fermetures en air turbulent, plus probables accéléré, moins avec les oreilles.
  if (!p.collapse && !p.front && !p.reserve && air.turbulence > 0.45 - 0.2 * accel
      && random() < (air.turbulence - 0.45 + 0.2 * accel) * (input.ears ? 0.1 : 0.28) * dt) {
    if (accel > 0.5 && random() < 0.35) p.front = 1.8;
    else {
      p.collapse = random() < 0.5 ? -1 : 1;
      p.collapseTime = 3.5;
    }
  }
  if (p.collapse) {
    // On rouvre en pompant du côté fermé.
    p.collapseTime -= dt * (1 + 2.5 * (p.collapse < 0 ? left : right));
    if (p.collapseTime <= 0) p.collapse = 0;
  }
  if (p.front) p.front = Math.max(0, p.front - dt * (1 + 1.5 * sym));

  // Spirale engagée : un virage appuyé et prolongé accélère tout seul.
  const spiralling = !p.stalled && !p.spin && Math.abs(diff) > 0.45;
  p.spiral = clamp(p.spiral + (spiralling ? dt / 6 : -dt / 2.5), 0, 1);

  p.ears = approach(p.ears, input.ears ? 1 : 0, 3, dt);

  let { speed, sink } = polar(sym, accel);
  let bankTarget = clamp(diff * 0.7, -0.7, 0.7);
  bankTarget += Math.sign(diff) * p.spiral ** 2 * 0.45;
  sink += p.spiral ** 2 * 9 + p.ears * 1.4 + Math.max(0, -p.pitch) * 2.5;
  speed += p.spiral * 6 - p.ears * 0.4 + Math.max(0, -p.pitch) * 4 - Math.max(0, p.pitch) * 2;
  if (p.collapse) { bankTarget += p.collapse * 0.35; sink += 2.2; speed -= 1.5; }
  if (p.front) { sink += 3; speed *= 0.6; }
  if (p.spin) { speed = 3; sink = 6.5; bankTarget = p.spin * 0.25; }
  if (p.stalled) { speed = 1.2; sink = 7.5; bankTarget = 0; }
  if (p.reserve) {
    speed = 1; sink = 5.5; bankTarget = 0;
    p.collapse = p.front = p.spin = p.spiral = p.surge = p.pitch = 0;
    p.stalled = false;
  }

  // Roulis : pendule peu amorti, qu'on peut amplifier en freinant en rythme (wing-overs).
  // Une aile portée plus que l'autre fait aussi basculer.
  const zeta = 0.2 + 0.45 * p.spiral;
  p.bankRate += (4.4 * (bankTarget - p.bank) - 2 * zeta * 2.1 * p.bankRate
    - clamp(air.roll || 0, -3, 3) * 0.55
    + rough * 1.8 * Math.sin(p.t * 3.1 + 1) * Math.sin(p.t * 1.13)) * dt;
  p.bank = clamp(p.bank + p.bankRate * dt, -1.35, 1.35);
  p.speed = approach(p.speed, Math.max(0, speed), 1.4, dt);

  const cos = Math.cos(Math.min(Math.abs(p.bank), 1.1));
  let turn = p.reserve ? 0 : G * Math.tan(clamp(p.bank, -1.1, 1.1)) / Math.max(p.speed, 6);
  if (p.spin) turn = p.spin * 2.4;
  p.heading = (p.heading + turn * dt + 4 * Math.PI) % (2 * Math.PI);
  if (!p.spin) sink /= Math.pow(cos, 1.5);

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
export function airAt(x, y, z, t, weather, heightAt, heading = 0) {
  const wind = windVector(weather.windFrom, weather.windSpeed);
  const ground = heightAt(x, z);
  const agl = Math.max(0, y - ground);
  const gradient = 0.55 + 0.45 * clamp(agl / 35, 0, 1);   // le vent faiblit près du sol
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
  // Différence d'ascendance entre les deux bouts d'aile (droit moins gauche).
  const rx = Math.cos(heading) * 9, rz = Math.sin(heading) * 9;
  const roll = (thermalLift(x + rx, y, z + rz, ground, weather, wind)
    - thermalLift(x - rx, y, z - rz, ground, weather, wind)) * 5;
  const turbulence = clamp(lee * 1.4 + (weather.windSpeed > 7 ? 0.15 : 0) + Math.max(0, thermal - 2.5) * 0.12, 0, 1);
  return {
    wx: wind.x * gradient * (1 + 0.15 * gust),
    wz: wind.z * gradient * (1 + 0.15 * gust),
    lift: ridge + thermal + gust * (0.15 + turbulence * 1.2),
    turbulence,
    roll,
  };
}

/** Juge le contact avec le sol. */
export function judgeLanding(p, slope, water) {
  if (water) return { grade: 'water', title: 'Amerrissage', text: 'Tu as fini dans l\'eau.' };
  const ground = Math.hypot(p.vx, p.vz), sink = -p.vy;
  if (p.reserve) return { grade: 'reserve', title: 'Posé sous secours', text: 'Entier, c\'est l\'essentiel.' };
  if (sink > 3.5 || Math.abs(p.bank) > 0.45 || p.stalledFor > 0.8 || p.spin || slope > 0.9 || (slope > 0.45 && ground > 7)) {
    return { grade: 'crash', title: 'Crash', text: 'Arrive les ailes à plat, face au vent, et freine à fond au dernier moment.' };
  }
  if (sink > 1.8 || ground > 6) {
    return { grade: 'hard', title: 'Posé brutal', text: 'Pense à l\'arrondi : les deux freins, vers 2 m du sol.' };
  }
  return { grade: 'good', title: 'Beau posé !', text: 'Arrondi propre, sur tes deux pieds.' };
}
