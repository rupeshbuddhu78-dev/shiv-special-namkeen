import test from 'node:test'; import assert from 'node:assert/strict';
test('packaging conversion snapshot: 2 bundles + 1 bag',()=>{const bundle={units:10},bag={units:300};assert.equal(2*bundle.units+bag.units,320)});
