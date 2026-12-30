import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readBuildings, fitRectangle, addBuilding } from '../app/src/main/assets/www/buildings.js';
import { streamline, airColor } from '../app/src/main/assets/www/airview.js';

test('une vraie tuile OpenStreetMap donne des bâtiments plausibles', () => {
  const file = readFileSync(new URL('./fixtures/talloires.pbf', import.meta.url));
  const list = readBuildings(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  assert.ok(list.length > 200, `${list.length} bâtiments`);
  for (const b of list) {
    assert.ok(b.height > 0 && b.height < 80);
    assert.ok(b.outer.length >= 3 && b.outer.every(([x, y]) => x > -0.1 && x < 1.1 && y > -0.1 && y < 1.1));
  }
});

test('rectangle orienté : dimensions et remplissage', () => {
  const c = Math.cos(0.5), s = Math.sin(0.5);
  const r = fitRectangle([[-3, -6], [3, -6], [3, 6], [-3, 6]].map(([a, b]) => [a * c - b * s + 50, a * s + b * c - 20]));
  assert.ok(Math.abs(r.l - 6) < 1e-6 && Math.abs(r.w - 3) < 1e-6 && Math.abs(r.x - 50) < 1e-6 && Math.abs(r.fill - 1) < 1e-6);
});

test('maison à pans, bâtiment plat et cour : faces vers l\'extérieur, hauteur respectée', () => {
  const color = { r: 1, g: 1, b: 1 };
  const box = (w, l) => [[-w, -l], [w, -l], [w, l], [-w, l]];
  for (const b of [{ outer: box(4, 6), holes: [] }, { outer: box(30, 40), holes: [box(10, 10).reverse()] }]) {
    const v = { pos: [], tri(...t) { this.pos.push(t.slice(0, 3)); }, side(x0, z0, x1, z1, y0, y1) { this.pos.push([[x0, y0, z0], [x0, y1, z0], [x1, y1, z1]]); } };
    const top = addBuilding(v, { ...b, height: 9, base: 0 }, 100, 99, color, color);
    assert.ok(top > 105 && top <= 109);
    const ys = v.pos.flat().map(p => p[1]);
    assert.ok(Math.max(...ys) < 109.2 && Math.min(...ys) < 99);
    for (const [p, q, r] of v.pos) {
      const u = q.map((k, i) => k - p[i]), w = r.map((k, i) => k - p[i]);
      const ny = u[2] * w[0] - u[0] * w[2];
      assert.ok(ny > -1e-6, 'un toit regarde vers le haut');
    }
  }
});

test('filet d\'air : reste au-dessus du sol, suit le vent et fait des boucles rouges dans le rotor', () => {
  const ridge = x => 400 * Math.exp(-((x / 250) ** 2));
  const weather = { windFrom: 270, windSpeed: 7, thermal: 0, ceiling: 3000, seed: 1 };
  const windward = [...streamline(-700, 40, 0, 40, weather, ridge)], lee = [...streamline(260, ridge(260) + 40, 0, 70, weather, ridge)];
  for (const p of [...windward, ...lee]) assert.ok(p.y > ridge(p.x) && Number.isFinite(p.t));
  assert.ok(windward.at(-1).x > windward[0].x + 300);
  const back = lee.slice(1).filter((p, i) => p.x < lee[i].x).length;
  assert.ok(back > 8, `${back} segments à contre-vent`);
  assert.ok(lee.some(p => p.color[0] > 0.9 && p.color[1] < 0.3));
  assert.deepEqual(airColor(0, 0), [0.95, 0.97, 1]);
});
