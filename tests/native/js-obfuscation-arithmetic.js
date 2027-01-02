// Compare generated integer expressions across fresh obfuscated builds.
// The corpus is deterministic; emission uses the compiler's normal randomness.
const assert = require('assert'), vm = require('vm');
const path = require('path');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
let seed = 0x318eac;
function random(n) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; }
const leaves = ['x', 'y', '0', '1', '-1', '2147483647', '-2147483648'];
const ops = ['+', '-', '*', '^', '|', '&', '<<', '>>', '>>>'];
function expr(depth) {
  if (!depth || random(4) === 0) return leaves[random(leaves.length)];
  return '(' + expr(depth - 1) + ' ' + ops[random(ops.length)] + ' ' + expr(depth - 1) + ')';
}
let source = '';
for (let i = 0; i < 32; i++) source += `@neverinline\ndef hidden${i}(x int, y int) int { return ${expr(4)} }\n@export\ndef sample${i}(x int, y int) int { return hidden${i}(x, y) }\n`;
function compile(options) {
  const r = api.compile({inputs: [{name: 'arithmetic.sk', contents: source}], target: 'js', ...options});
  assert(!r.log.text.includes('error:'), r.log.text);
  assert.strictEqual(r.outputs.length, 1);
  const ctx = {};
  vm.runInNewContext(r.outputs[0].contents, ctx, {timeout: 2000});
  return ctx;
}
const values = [-2147483648, -2147483647, -65535, -1, 0, 1, 123456789, 2147483647];
let checks = 0;
for (const release of [false, true]) {
  const expected = compile({release});
  for (let build = 0; build < 6; build++) {
    const actual = compile({release, obfuscate: true});
    for (let i = 0; i < 32; i++) for (const x of values) for (const y of values) {
      assert.strictEqual(actual['sample' + i](x, y), expected['sample' + i](x, y), `${release}, ${build}, ${i}, ${x}, ${y}`);
      checks++;
    }
  }
}
console.log(checks + ' randomized-build arithmetic comparisons passed');
