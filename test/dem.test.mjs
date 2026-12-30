import test from 'node:test';
import assert from 'node:assert/strict';
import { sample, holes, inFrance, loadDem } from '../app/src/main/assets/www/dem.js';

test('sample : exact au centre des points, continu entre eux, en 128 comme en 256', () => {
  for (const S of [128, 256]) {
    const d = new Float32Array(S * S).map((_, k) => (k % S) * 2 + Math.floor(k / S));
    assert.ok(Math.abs(sample(d, 10.5 / S, 20.5 / S) - 40) < 1e-6);
    assert.ok(Math.abs(sample(d, 11 / S, 20.5 / S) - 41) < 1e-6);
    assert.ok(Number.isFinite(sample(d, 0, 0)) && Number.isFinite(sample(d, 1, 1)));
  }
});

test('trous : repérés et élargis de deux points', () => {
  const d = new Float32Array(128 * 128).fill(500);
  assert.equal(holes(d).count, 0);
  d[50 * 128 + 60] = -9999;
  assert.equal(holes(d).count, 25);
});

test('emprise : la France oui, Berne et New York non', () => {
  assert.ok(inFrance(14, 8476, 5862));                       // la Forclaz
  assert.ok(!inFrance(14, 4824, 6157));
});

test('chargement : LiDAR, trou bouché par le relief IGN, LiDAR absent', async () => {
  const real = globalThis.fetch, flat = v => new Float32Array(65536).fill(v);
  let lidar, rge;
  globalThis.fetch = async url => {
    const h = url.startsWith('lidar') ? lidar : rge;
    return h ? { ok: true, arrayBuffer: async () => h.slice().buffer } : { ok: false };
  };
  try {
    lidar = flat(800); rge = flat(790);
    assert.deepEqual((({ h, lidar: l }) => [h[0], l])(await loadDem(16, 33904, 23448)), [800, 1]);
    lidar[1000] = -9999;
    const mixed = await loadDem(16, 33904, 23448);
    assert.equal(mixed.h[1000], 790); assert.equal(mixed.h[5000], 800); assert.ok(mixed.lidar > 0.99);
    lidar = null;
    assert.equal((await loadDem(16, 33904, 23448)).h[7], 790);
    rge = null;
    assert.equal(await loadDem(16, 33904, 23448), false, 'rien de fin : on garde le zoom 14');
    assert.equal(await loadDem(16, 19296, 24628), false, 'hors de France');
  } finally { globalThis.fetch = real; }
});
