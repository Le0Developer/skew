const assert = require('assert');
const path = require('path');
const vm = require('vm');
const {readerName} = require('./js-obfuscation-inspect');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function fixture(options = {}) {
  const result = api.compile({inputs: [{name: 'stateful.sk', contents: `
    @export
    def read(n int, m int) int { return n + m + n - m - n + 7 }
  `}], target: 'js', jsStatefulValues: true, ...options});
  assert.strictEqual(result.log.text, '');
  const code = result.outputs[0].contents;
  const exports = code.match(/^\(function\(([^, )]+)/)[1];
  return code.replace('})(this', exports + '.makeReader=' + readerName(code) + ';})(this');
}
function reader(ctx, values, schedule) {
  const key = 1234567;
  const next = ctx.makeReader(schedule.map(i => i ^ key), key);
  values.forEach((value, i) => next(i ^ key, value));
  return next;
}
for (const release of [false, true]) {
  let now = 0;
  const ctx = {Date: {now() { return now; }}};
  vm.runInNewContext(fixture({release}), ctx);
  const first = Object.freeze({value: 1}), second = Object.freeze({value: 2});
  const next = reader(ctx, [first, second, 123], [0, 1, 0, 2]);
  assert.strictEqual(next(), first);
  assert.strictEqual(next(), second);
  assert.strictEqual(next(), first);
  assert.strictEqual(next(), 123);
  assert.strictEqual(next(), null);
  assert.strictEqual(next(), null);
  // Extra calls consume values instead of checking indexes or tickets.
  const shifted = reader(ctx, [first, second, 123], [0, 1, 2]);
  assert.doesNotThrow(() => shifted());
  assert.strictEqual(shifted(), second);
  assert.strictEqual(shifted(), 123);
  assert.strictEqual(shifted(), null);
  const nil = reader(ctx, [null, undefined, false, 0], [0, 1, 2, 3]);
  assert.strictEqual(nil(), null);
  assert.strictEqual(nil(), undefined);
  assert.strictEqual(nil(), false);
  assert.strictEqual(nil(), 0);
  assert.strictEqual(nil(), null);
  // Expiry includes time between calls and latches without throwing.
  const expired = reader(ctx, [first, second], [0, 1]);
  assert.strictEqual(expired(), first);
  now += 1001;
  assert.strictEqual(expired(), null);
  now = 0;
  assert.strictEqual(expired(), null);
  assert.strictEqual(ctx.read(2, 3), 9);
  ctx.Date.now = () => { throw Error('replacement clock used'); };
  assert.strictEqual(reader(ctx, [7], [0])(), 7);
}
for (const elapsed of [0, 1000, 1001, -1, NaN, Infinity]) {
  let now = 0;
  const ctx = {Date: {now: () => now}};
  vm.runInNewContext(fixture(), ctx);
  const next = reader(ctx, [7, 11], [0, 1]);
  now = elapsed;
  assert.strictEqual(next(), elapsed >= 0 && elapsed <= 1000 ? 7 : null);
  if (!(elapsed >= 0 && elapsed <= 1000)) {
    now = 0;
    assert.strictEqual(next(), null);
  }
}
// Capture the monotonic clock once, bound to its receiver.
{
  let ticks = 0, captures = 0;
  const monotonic = {get now() { captures++; return now; }};
  function now() { assert.strictEqual(this, monotonic); return ticks++; }
  now.bind = now.call = () => { throw Error('own invocation hook used'); };
  const ctx = {performance: monotonic, Date: {now() { throw Error('wall clock used'); }}};
  vm.runInNewContext(fixture(), ctx);
  const next = reader(ctx, [7, 11], [0, 1]);
  assert.strictEqual(next(), 7);
  Object.defineProperty(monotonic, 'now', {value() { throw Error('replacement clock used'); }});
  assert.strictEqual(next(), 11);
  assert.strictEqual(captures, 1);
}
// Runtime storage and schedules ignore inherited numeric accessors.
for (const options of [{}, {release: true}, {obfuscate: true}]) {
  for (const prototype of ['Array.prototype', 'Object.prototype']) {
    for (const index of [0, 1, 2]) {
      const ctx = vm.createContext({});
      vm.runInContext(fixture(options), ctx);
      vm.runInContext(`Object.defineProperty(${prototype}, '${index}', {
        configurable: true,
        get() { throw Error('private storage read intercepted'); },
        set() { throw Error('private storage write intercepted'); }
      })`, ctx);
      assert.strictEqual(ctx.read(2, 3), 9);
      assert.strictEqual(ctx.read(-3, 3), 4);
    }
  }
}
console.log('Sequential stateful value reader regressions passed');
