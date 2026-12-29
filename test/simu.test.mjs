import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calibration, STEPS, readSimulator, recentre, complete } from '../app/src/main/assets/www/simu.js';

// Boîtier simulé : axe 0 sellette, 1 frein gauche monté à l'envers, 2 frein droit, 3 accélérateur.
// Bouton 2 : contact de secours fermé au repos.
const rig = ({ left = 0, right = 0, lean = 0, foot = 0, go = false, view = false, pin = false } = {}) => ({
  axes: [0.05 + lean * 0.3 + left * 0.03, 0.6 - left * 0.7, -0.5 + right * 0.8, -0.9 + foot * 1.2],
  buttons: [go, view, !pin],
});
const POSES = {
  rest: {}, left: { left: 1 }, right: { right: 1 }, leanLeft: { lean: -1 }, leanRight: { lean: 1 },
  go: { go: true }, view: { view: true }, reserve: { pin: true }, accel: { foot: 1 },
};
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.01;
function hold(c, pose, seconds) {
  const { axes, buttons } = rig(pose);
  for (let i = 0; i < seconds * 60; i++) c.feed(axes.map(v => v + noise()), buttons, 1 / 60);
}
function calibrate(skip = []) {
  const c = new Calibration('boitier');
  for (const s of STEPS) {
    assert.equal(c.step.id, s.id);
    if (skip.includes(s.id)) { c.skip(); continue; }
    hold(c, POSES[s.id], 1.5);
    hold(c, {}, 0.3);
  }
  assert.ok(c.done);
  return c.result;
}
const read = (cal, pose) => { const r = rig(pose); return readSimulator(cal, r.axes, r.buttons); };

test('réglage guidé : chaque capteur est reconnu, même monté à l\'envers', () => {
  const cal = calibrate();
  assert.ok(complete(cal));
  const idle = read(cal, {});
  assert.deepEqual([idle.left, idle.right, idle.accel, idle.shift, idle.go, idle.reserve], [0, 0, 0, 0, false, false]);
  assert.ok(read(cal, { left: 1 }).left > 0.98 && read(cal, { left: 1 }).right === 0);
  assert.ok(Math.abs(read(cal, { right: 0.5 }).right - 0.5) < 0.03);
  assert.ok(read(cal, { lean: -1 }).shift < -0.98 && read(cal, { lean: 1 }).shift > 0.98);
  assert.ok(read(cal, { foot: 1 }).accel > 0.98);
  assert.ok(read(cal, { go: true }).go && read(cal, { pin: true }).reserve);
});

test('réglage : on peut se passer d\'accélérateur, de bouton vue et de secours, pas des freins', () => {
  const cal = calibrate(['view', 'reserve', 'accel']);
  assert.ok(complete(cal));
  assert.equal(read(cal, { foot: 1 }).accel, 0);
  const c = new Calibration('x');
  hold(c, {}, 1.2);
  c.skip();
  assert.equal(c.step.id, 'left');
});

test('réglage : bouger, garder le frein tiré ou se pencher du même côté ne valide rien', () => {
  const c = new Calibration('x');
  for (let i = 0; i < 300; i++) c.feed(rig({ lean: Math.sin(i / 8) }).axes, [false, false, true], 1 / 60);
  assert.equal(c.step.id, 'rest');
  hold(c, {}, 1.5); hold(c, { left: 1 }, 5);
  assert.equal(c.step.id, 'right');
  assert.ok(c.releasing);
  hold(c, {}, 0.3); hold(c, { right: 1 }, 1.5); hold(c, {}, 0.3);
  hold(c, { lean: -1 }, 1.5); hold(c, {}, 0.3); hold(c, { lean: -1 }, 3);
  assert.equal(c.step.id, 'leanRight');
  assert.ok(c.warning);
});

test('recentrer : la position assise du moment devient le milieu', () => {
  const cal = calibrate();
  recentre(cal, rig({ lean: 0.4 }).axes);
  assert.equal(read(cal, { lean: 0.4 }).shift, 0);
  assert.ok(read(cal, { lean: 0 }).shift < -0.2);
});

test('boîtier débranché ou incomplet : commandes au repos', () => {
  const r = readSimulator(calibrate(), [], []);
  assert.deepEqual([r.left, r.right, r.shift, r.accel, r.go, r.reserve], [0, 0, 0, 0, false, false]);
});
