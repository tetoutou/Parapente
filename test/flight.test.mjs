import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reading, realWinds } from '../app/src/main/assets/www/wind.js';
import { createPilot, step, airAt, windVector, thermalInCell, thermalLift, judgeLanding, createLaunch, stepLaunch, flowOver, headingVector, meanAir, moveHand } from '../app/src/main/assets/www/flight.js';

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

test('tangage : relâcher les freins fait plonger un peu la voile, puis elle se calme vite', () => {
  const p = fly(createPilot(0, 1000, 0, 0), { left: 0.6, right: 0.6 }, 10);
  const pitch = sample(p, {}, 6, 'pitch');
  assert.ok(Math.min(...pitch) < -0.06 && Math.min(...pitch) > -0.2, `${Math.min(...pitch)}`);
  assert.ok(pitch.slice(240).every(v => Math.abs(v) < 0.04));
});

test('la main tire et relâche le frein en douceur', () => {
  const time = (from, to, quick) => { let v = from, t = 0; while (Math.abs(v - to) > 0.03 && t < 9) { v = moveHand(v, to, 1 / 60, quick); t += 1 / 60; } return t; };
  assert.ok(time(0, 1) > 1.6 && time(0, 1) < 2.6 && time(1, 0) > 1.2 && time(0, 1, true) < 1.4);
  let v = 0;
  for (let i = 0; i < 600; i++) { v = moveHand(v, 0.4, 1 / 20); assert.ok(v <= 0.4 + 1e-9); }
  assert.ok(Math.abs(v - 0.4) < 1e-6);
});

test('en air agité, la voile bouge sans se balancer', () => {
  const p = createPilot(0, 1000, 0, 0);
  for (let i = 0; i < 3600; i++) {
    step(p, {}, { ...calm, turbulence: 0.3, lift: Math.sin(i / 60 * 1.7) * 0.4 }, 1 / 60, () => 1);
    assert.ok(Math.abs(p.pitch) < 0.16 && Math.abs(p.bank) < 0.12, `${p.pitch} ${p.bank}`);
  }
});

test('avec la vitesse de main réelle, l\'arrondi permet un beau posé', () => {
  const p = fly(createPilot(0, 100, 0, 0), {}, 8), ground = p.y - 14;
  let hand = 0;
  for (let i = 0; i < 6000 && p.y > ground; i++) {
    const h = p.y - ground;
    hand = moveHand(hand, h < 2 ? 0.9 : 0, 1 / 60, h < 12);
    step(p, { left: hand, right: hand }, calm, 1 / 60, () => 1);
  }
  assert.equal(judgeLanding(p, 0, false).grade, 'good', `${p.vy} ${p.speed}`);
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

// Crête de 200 m, longue, face à l'ouest.
const crest = x => 200 * Math.exp(-((x / 250) ** 2));
const west = speed => ({ windFrom: 270, windSpeed: speed, thermal: 0, ceiling: 3000, seed: 1 });

test('écoulement : le vent accélère sur la crête, l\'effet faiblit avec la hauteur', () => {
  const at = (x, agl) => flowOver(x, crest(x) + agl, 0, { x: 7, z: 0 }, crest);
  assert.ok(at(0, 20).boost > 1.2);
  assert.ok(at(-150, 50).up > 1.5 && at(-150, 50).up > at(-150, 400).up * 2);
  assert.ok(at(-1500, 50).up < 0.4);
  const flat = flowOver(0, 50, 0, { x: 7, z: 0 }, () => 0);
  assert.deepEqual([flat.up, flat.boost, flat.wake].map(v => Math.abs(v)), [0, 1, 0]);
});

test('sous le vent : rotor derrière la crête même au-dessus du plat, calme au-dessus et très loin', () => {
  const wake = (x, agl) => flowOver(x, crest(x) + agl, 0, { x: 7, z: 0 }, crest).wake;
  assert.ok(wake(350, 30) > 0.7 && wake(600, 20) > 0.3);
  assert.equal(wake(350, 250), 0);
  assert.equal(wake(-200, 20), 0);
  assert.equal(wake(3000, 20), 0);
});

test('une pente douce n\'a pas de rotor', () => {
  const gentle = x => 60 * Math.exp(-((x / 500) ** 2));
  assert.equal(flowOver(300, gentle(300) + 10, 0, { x: 7, z: 0 }, gentle).wake, 0);
});

// Allers-retours le long de la crête en gardant une dérive qui compense le vent.
function soar(speed, x, seconds) {
  const p = createPilot(x, crest(x) + 40, 0, 0), w = west(speed);
  let low = Infinity, shut = 0;
  for (let i = 0; i < seconds * 60; i++) {
    const air = airAt(p.x, p.y, p.z, p.t, w, crest, p.heading);
    const crab = Math.asin(Math.max(-0.95, Math.min(0.95, air.wx / 10.5 + (p.x - x) / 200)));
    const wanted = -crab;
    const err = Math.atan2(Math.sin(wanted - p.heading), Math.cos(wanted - p.heading));
    step(p, { shift: Math.max(-1, Math.min(1, err * 2)) }, air, 1 / 60, () => shut++ && 1);
    low = Math.min(low, p.y - crest(p.x));
    if (low < 0) break;
  }
  return { gain: p.y - crest(x) - 40, low, p };
}

test('soaring : on tient et on monte par vent soutenu, on descend par vent faible', () => {
  const strong = soar(7, -130, 120), weak = soar(1.5, -130, 60);
  assert.ok(strong.low > 10 && strong.gain > 30, `gain ${strong.gain}`);
  assert.ok(strong.p.y < 200 + 400, 'plafonne au-dessus de la crête');
  assert.ok(weak.gain < -20, `gain ${weak.gain}`);
});

test('sous le vent : on descend bien plus vite que dans l\'air calme', () => {
  const lee = soar(7, 250, 12);
  assert.ok(lee.gain / Math.max(1, lee.p.t) < -2, `${lee.gain} m en ${lee.p.t} s`);
});

test('entrer face au vent dans un vent plus fort fait monter et cabre ; l\'inverse fait plonger', () => {
  const go = wz => {
    const p = fly(createPilot(0, 1000, 0, 0), {}, 15);
    let peak = p.pitch, vy = p.vy;
    for (let i = 0; i < 90; i++) {
      step(p, {}, { ...calm, wz: wz * Math.min(1, i / 30) }, 1 / 60, () => 1);
      if (Math.abs(p.pitch) > Math.abs(peak)) peak = p.pitch;
      if (Math.abs(p.vy + 1.1) > Math.abs(vy + 1.1)) vy = p.vy;
    }
    return { peak, vy };
  };
  const gain = go(3), loss = go(-3);
  assert.ok(gain.vy > -0.6 && gain.peak > 0.03);
  assert.ok(loss.vy < -1.6 && loss.peak < -0.03);
});

test('vent réel : lecture d\'une balise, rejet des mesures éteintes ou anciennes', () => {
  const now = Date.parse('2026-06-01T12:00:00Z');
  const s = (date, state = 'on') => ({ id: 7, meta: { name: 'Déco ' }, location: { latitude: 45, longitude: 6 },
    measurements: { date, wind_heading: 270, wind_speed_avg: 18, wind_speed_max: 27 }, status: { state } });
  const r = reading(s('2026-06-01T11:50:00Z'), now);
  assert.deepEqual([r.name, r.from, r.speed, r.gust, r.age], ['Déco', 270, 5, 7.5, 10]);
  assert.equal(reading(s('2026-06-01T09:00:00Z'), now), null);
  assert.equal(reading(s('2026-06-01T11:50:00Z', 'off'), now), null);
});

test('vent réel : la balise à la bonne altitude passe avant celle de la vallée, la prévision en dernier', async t => {
  const date = new Date().toISOString();
  const s = (id, latitude) => ({ id, meta: { name: `b${id}` }, location: { latitude, longitude: 6 },
    measurements: { date, wind_heading: 0, wind_speed_avg: 10, wind_speed_max: 12 }, status: { state: 'on' } });
  t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: async () => url.startsWith('wind')
    ? { data: [s(1, 45.02), s(2, 45.05), s(3, 47)] }
    : { properties: { timeseries: [{ time: date, data: { instant: { details: { wind_from_direction: 90, wind_speed: 2 } } } }] } } }));
  const list = await realWinds(45, 6, async lat => (lat === 45.02 ? 400 : 1300));
  assert.deepEqual(list.map(b => b.id), [2, 1, 'model']);
});

test('vent modéré : le décollage réussit du premier coup sans toucher aux freins', () => {
  for (const wind of [1.5, 2.5, 3.5]) {
    const r = run({ go: true }, headwind(wind), 0.2, 8);
    assert.ok(r.flew, `vent ${wind}`);
  }
});

test('vue Air : l\'air dessiné est la moyenne de l\'air qui porte la voile', () => {
  const ridge = x => 400 * Math.exp(-((x / 250) ** 2));
  const weather = { windFrom: 270, windSpeed: 7, thermal: 0, ceiling: 3000, seed: 1, gustiness: 0.15 };
  for (const [x, up] of [[-200, 60], [0, 40], [300, 50], [600, 40]]) {
    const y = ridge(x) + up, mean = meanAir(x, y, 0, weather, ridge);
    let lift = 0, wx = 0, wake = 0;
    const N = 6000;
    for (let i = 0; i < N; i++) { const a = airAt(x, y, 0, i * 0.37, weather, ridge); lift += a.lift / N; wx += a.wx / N; wake += a.wake / N; }
    assert.ok(Math.abs(lift - mean.lift) < 0.25 && Math.abs(wx - mean.wx) < 0.5, `x=${x} ${lift} ${mean.lift} ${wx} ${mean.wx}`);
    assert.ok(Math.abs(wake - mean.wake) < 1e-6);
  }
});
