import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treeModels, KIND } from '../app/src/main/assets/www/trees.js';

test('modèles d\'arbres : un par espèce, dans le cadre de prise de vue, assez légers', () => {
  const models = treeModels();
  assert.equal(models.length, Math.max(...Object.values(KIND).flat()) + 1);
  for (const g of models) {
    assert.ok(g.index.count / 3 < 500);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      assert.ok(Math.hypot(x, z) < 0.62 && y > -0.1 && y < 1.08, `${x} ${y} ${z}`);
    }
  }
});
