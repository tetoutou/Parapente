import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPilot, step, airAt, windVector, thermalInCell, thermalLift, judgeLanding, createLaunch, stepLaunch } from '../app/src/main/assets/www/flight.js';

const calm = { wx: 0, wz: 0, lift: 0, turbulence: 0 };
const fly = (p, input, seconds, air = calm) => {
  for (let i = 0; i < seconds * 60; i++) step(p, input, air, 1 / 60, () => 1);
  return p;
};

test('bras hauts : environ 38 km/h et 1,1 m/s de chute', () => {
  const p = fly(createPilot(0, 1000, 0, 0), {}, 20);
  assert.ok(Math.abs(p.speed - 10.5) < 0.1);
  assert.ok(Math.abs(p.vy + 1.1) < 0.05);
  assert.ok(p.z < -200, 'cap au nord');
});

test('frein droit : virage à droite', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { right: 0.6 }, 4);
  assert.ok(p.bank > 0.2);
  assert.ok(p.heading > 0.5 && p.heading < Math.PI * 1.5);
});

test('accélérateur : plus vite, chute plus', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { accel: 1 }, 15);
  assert.ok(p.speed > 14 && p.vy < -1.8);
});

test('freins à fond trop longtemps : décrochage, puis reprise', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { left: 1, right: 1 }, 5);
  assert.ok(p.stalled && p.vy < -5);
  fly(p, {}, 8);
  assert.ok(!p.stalled && p.speed > 10);
});

test('l\'arrondi réduit la chute et la vitesse', () => {
  const p = fly(createPilot(0, 1000, 0, 0), {}, 10);
  for (let i = 0; i < 60; i++) {
    const b = Math.min(1, i / 36);
    step(p, { left: b, right: b }, calm, 1 / 60, () => 1);
  }
  const r = judgeLanding(p, 0, false);
  assert.equal(r.grade, 'good', `vy=${p.vy} v=${Math.hypot(p.vx, p.vz)}`);
});

test('poser sans freiner par vent nul est brutal', () => {
  const p = fly(createPilot(0, 1000, 0, 0), {}, 10);
  assert.equal(judgeLanding(p, 0, false).grade, 'hard');
});

test('vent d\'ouest : pousse vers l\'est', () => {
  const w = windVector(270, 5);
  assert.ok(w.x > 4.9 && Math.abs(w.z) < 1e-9);
});

test('ascendance au vent d\'une pente, descendance sous le vent', () => {
  const hill = x => Math.max(0, Math.min(400, x * 0.5));   // monte vers l'est
  const w = { windFrom: 270, windSpeed: 6, thermal: 0, ceiling: 2000, seed: 1 };
  assert.ok(airAt(300, 180, 0, 0, w, hill).lift > 1.5);
  const lee = airAt(300, 180, 0, 0, { ...w, windFrom: 90 }, hill);
  assert.ok(lee.lift < -1 && lee.turbulence > 0.5);
});

test('un thermique porte en son centre et pas au-dessus du plafond', () => {
  const w = { thermal: 3, ceiling: 2000, seed: 3 };
  let t;
  for (let i = 0; !t; i++) t = thermalInCell(i, 0, w);
  const still = { x: 0, z: 0 };
  assert.ok(thermalLift(t.x, 800, t.z, 500, w, still) > 1);
  assert.equal(thermalLift(t.x, 2100, t.z, 500, w, still), 0);
});

test('secours : descente verticale lente', () => {
  const p = createPilot(0, 1000, 0, 0);
  p.reserve = true;
  fly(p, {}, 10);
  assert.ok(Math.abs(p.vy + 5.5) < 0.2);
  assert.equal(judgeLanding(p, 0, false).grade, 'reserve');
});

test('frein d\'un seul côté à fond : vrille, qui s\'arrête quand on relève la main', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { right: 1 }, 4);
  assert.equal(p.spin, 1);
  assert.ok(p.vy < -5);
  fly(p, {}, 10);
  assert.equal(p.spin, 0);
});

test('virage appuyé prolongé : spirale engagée', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { left: 0.7 }, 12);
  assert.ok(p.spiral > 0.9 && p.vy < -8 && p.bank < -0.8, `vy=${p.vy} bank=${p.bank}`);
  assert.equal(p.spin, 0);
});

test('sortie de décrochage : l\'avant ferme si on ne temporise pas', () => {
  const free = fly(createPilot(0, 1000, 0, 0), { left: 1, right: 1 }, 4);
  fly(free, {}, 1.8);
  assert.ok(free.front > 0);
  const damped = fly(createPilot(0, 1000, 0, 0), { left: 1, right: 1 }, 4);
  fly(damped, {}, 0.3);
  fly(damped, { left: 0.4, right: 0.4 }, 0.5);
  fly(damped, {}, 2);
  assert.equal(damped.front, 0);
});

test('les oreilles augmentent la chute', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { ears: true }, 10);
  assert.ok(p.vy < -2.2 && p.vy > -3);
});

const sample = (p, input, seconds, key) => {
  const out = [];
  for (let i = 0; i < seconds * 60; i++) { step(p, input, calm, 1 / 60, () => 1); out.push(p[key]); }
  return out;
};

test('tangage : relâcher les freins fait osciller la voile d\'avant en arrière', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { left: 0.6, right: 0.6 }, 10);
  const pitch = sample(p, {}, 6, 'pitch');
  assert.ok(Math.min(...pitch) < -0.2 && Math.max(...pitch.slice(90)) > 0.08);
});

test('roulis : freiner en rythme amplifie le balancement', () => {
  const p = createPilot(0, 1000, 0, 0);
  const peak = input => Math.max(...sample(p, input, 1.5, 'bank').map(Math.abs));
  const first = peak({ right: 0.6 });
  for (let i = 0; i < 4; i++) { peak({ left: 0.6 }); peak({ right: 0.6 }); }
  assert.ok(peak({ left: 0.6 }) > first * 1.3);
});

test('une ascendance sous l\'aile droite fait basculer vers la gauche', () => {
  const p = fly(createPilot(0, 1000, 0, 0), {}, 2, { ...calm, roll: 2 });
  assert.ok(p.bank < -0.1);
});

const run = (input, air, slope, seconds) => {
  const p = createPilot(0, 1000, 0, 0), l = createLaunch();
  for (let i = 0; i < seconds * 60; i++) {
    if (stepLaunch(p, l, typeof input === 'function' ? input(l) : input, air, slope, 1 / 60)) return { p, l, flew: true, t: i / 60 };
  }
  return { p, l, flew: false };
};
const headwind = v => ({ ...calm, wz: v });      // cap au nord, vent du nord

test('décollage : gonfler et courir dans la pente suffit', () => {
  const r = run({ go: true }, headwind(1.9), 0.35, 12);
  assert.ok(r.flew && r.t > 2 && r.t < 8, `t=${r.t}`);
});

test('décollage impossible à plat sans vent, ou vent dans le dos', () => {
  assert.ok(!run({ go: true }, calm, 0, 30).flew);
  assert.ok(!run({ go: true }, headwind(-3), 0.2, 30).flew);
});

test('sans courir, la voile reste au sol ; lâcher en route la fait retomber', () => {
  assert.equal(run({}, headwind(3), 0.3, 5).l.wing, 0);
  const r = run(l => ({ go: l.wing < 0.5 && !l.seen && !(l.seen = l.wing > 0.45) }), calm, 0.3, 8);
  assert.equal(r.l.wing, 0);
});

test('vent fort : la voile dépasse le pilote s\'il ne temporise pas', () => {
  let failed = false;
  run(l => { failed ||= l.failed > 0; return { go: true }; }, headwind(4.5), 0, 4);
  assert.ok(failed);
  failed = false;
  run(l => { failed ||= l.failed > 0; return { go: true, left: 0.25, right: 0.25 }; }, headwind(4.5), 0, 4);
  assert.ok(!failed);
});

test('à inclinaison égale, la sellette fait perdre moins que le frein', () => {
  const settle = input => {
    const p = fly(createPilot(0, 1000, 0, 0), input, 25);
    return p;
  };
  const seat = settle({ shift: 1 }), brake = settle({ right: 0.4 / 0.7 * 0.78 });
  assert.ok(Math.abs(seat.bank - 0.4) < 0.02);
  assert.ok(seat.heading !== 0 && -seat.vy < 1.35, `vy=${seat.vy}`);
  assert.ok(-seat.vy < -brake.vy - 0.2, `sellette ${seat.vy}, frein ${brake.vy}`);
});
