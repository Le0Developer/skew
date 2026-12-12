// Compare optimized release output on the current Node runtime.
// node tests/native/array-records-bench.js [compiler]
const fs = require('fs');
const vm = require('vm');
const cp = require('child_process');
const assert = require('assert');
const path = require('path');
const os = require('os');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-array-bench-'));
const source = `class Color { var r int
 var g int
 var b int }
@export
def run(n int) int {
 var previous = Color.new(0, 0, 0)
 var sum = 0
 for i in 0..n {
  var a = Color.new(i, i + 1, i + 2)
  sum += a.r + previous.g + a.b
  previous = a
 }
 return sum
}`;
const input = path.join(dir, 'input.sk');
fs.writeFileSync(input, source);
try {
const variants = [[], ['--js-array-records']].map((flags, i) => {
 const output = path.join(dir, 'output-' + i + '.js');
 cp.execFileSync(process.execPath, [compiler, input, '--release', '--output-file=' + output, ...flags]);
 const code = fs.readFileSync(output, 'utf8');
 assert.strictEqual(/\bnew\b/.test(code), i === 0, code);
 const context = {};
 vm.runInNewContext(code, context);
 for (let j = 0; j < 5; j++) context.run(1000000);
 return {representation: i ? 'array' : 'object', code, run: context.run, times: []};
});
for (let round = 0; round < 11; round++) {
 for (const variant of round % 2 ? [...variants].reverse() : variants) {
  const start = process.hrtime.bigint();
  const result = variant.run(3000000);
  variant.times.push(Number(process.hrtime.bigint() - start) / 1e6);
  variant.result = result;
 }
}
for (const v of variants) {
 assert.strictEqual(v.result, variants[0].result);
 v.times.sort((a,b) => a-b);
 console.log(JSON.stringify({representation:v.representation, bytes:Buffer.byteLength(v.code), medianMs:v.times[5], result:v.result}));
}
} finally {
 fs.rmSync(dir, {recursive:true, force:true});
}
