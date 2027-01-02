const assert = require('assert');
const path = require('path');
const vm = require('vm');
const {readerName, identifier, escapeRegExp} = require('./js-obfuscation-inspect');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function fixture(options = {}, initialTicket = 0) {
  const result = api.compile({inputs: [{name: 'stateful.sk', contents: `
    @export
    def read(n int) int { return n + 7 }
  `}], target: 'js', jsStatefulValues: true, ...options});
  assert.strictEqual(result.log.text, '');
  let code = result.outputs[0].contents;
  const exports = code.match(/^\(function\(([^, )]+)/)[1];
  const reader = readerName(code);
  const storage = code.match(new RegExp('function\\s+' + escapeRegExp(reader) + '\\((' + identifier + '),'))[1];
  const start = code.indexOf('function ' + reader + '(');
  const returned = code.indexOf('return function(', start);
  assert(returned >= start);
  const turn = code.slice(start, returned).match(new RegExp('=false,(' + identifier + ')=0,'))[1];
  if (initialTicket) {
    const counter = code.slice(0, start).match(new RegExp('var ' + identifier + ',(' + identifier + ')=0;'))[1];
    code = code.replace(counter + '=0;', counter + '=' + initialTicket + ';');
  }
  // Test-only inspection of physical storage; production readers never expose it.
  const point = code.indexOf('return function(', code.indexOf('function ' + reader + '('));
  code = code.slice(0, point) + (initialTicket ? turn + '=' + initialTicket + ';' : '') +
    exports + '.inspectTurn=()=>'+turn+';' + exports + '.setTurn=$testTurn=>{'+turn+'=$testTurn};' +
    exports + '.inspectBacking=()=>'+storage+';' + code.slice(point);
  return code.replace('})(this', exports + '.makeReader=' + reader + ';})(this');
}
for (const release of [false, true]) {
  let now = 0;
  const ctx = {Date: {now() { return now; }}};
  vm.runInNewContext(fixture({release}), ctx);
  const values = [Object.freeze({n: 1}), Object.freeze({n: 2}), Object.freeze({n: 3})];
  const backing = values.slice();
  const key = 1234567, salt = 99999;
  const read = ctx.makeReader(backing, key);
  const storage = ctx.inspectBacking();
  assert.notStrictEqual(storage, backing);
  assert.strictEqual(Object.getPrototypeOf(storage), null);
  backing[0] = 'external replacement';
  let ticket = 0;
  for (const index of [2, 0, 2, 1, 0, 1, 2, 2]) {
    const before = Object.values(storage);
    assert.strictEqual(read(index ^ key ^ salt, salt, ++ticket), values[index]);
    assert(Object.values(storage).some((value, i) => value !== before[i]), 'live read did not change the backing layout');
  }
  // Public application code can run for arbitrarily long between accesses.
  now += 100000;
  assert.strictEqual(read(1 ^ key ^ salt, salt, ++ticket), values[1]);
  assert.strictEqual(ctx.read(2), 9);
  // A pause inside an individual lookup expires that reader permanently.
  let tick = 0;
  ctx.Date.now = () => ++tick; // The original clock reference is captured.
  const other = ctx.makeReader(values.slice(), key);
  assert.strictEqual(other(key ^ salt, salt, 1), values[0]);
  let slow = false;
  const attack = {Date: {now() { if (slow) now += 2000; return now; }}};
  vm.runInNewContext(fixture({release}), attack);
  const expired = attack.makeReader(values.slice(), key);
  slow = true;
  assert.throws(() => expired(key ^ salt, salt, 1), /Invalid stateful read/);
  // Restoring time must not revive the invalidated reader.
  slow = false;
  now = 0;
  attack.Date.now = () => now;
  assert.throws(() => expired(key ^ salt, salt, 1), /Invalid stateful read/);
  assert.throws(() => read(123456, 0, ++ticket), /Invalid stateful read/);
  assert.throws(() => read(key ^ salt, salt, ++ticket), /Invalid stateful read/);
}

// With both passes enabled, the opaque decoy condition must read the live
// constant table; a public arithmetic parity identity adds no dependency.
{
  const result = api.compile({inputs: [{name: 'decoy.sk', contents: `
    @export
    def read(n int) int { return n + 7 }
  `}], target: 'js', jsStatefulValues: true, jsInjectDeadCode: true});
  assert.strictEqual(result.log.text, '');
  const code = result.outputs[0].contents;
  assert.match(code, /var [\w$]+=[\w$]+\([^;]+,[\w$]+=[\w$]+\([^;]+;if\(/);
  assert.doesNotMatch(code, /\*\([\w$]+\+1\)\)&1/);
  const ctx = {};
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.read(2), 9);
}

// Non-finite or backwards elapsed time cannot pass the timeout comparison.
// Once rejected, a later healthy clock must not revive the reader.
for (const elapsed of [0, 1000]) {
  const times = [0, 0, elapsed];
  const ctx = {Date: {now() { return times.length ? times.shift() : 0; }}};
  vm.runInNewContext(fixture(), ctx);
  const key = 1234567, salt = 99999;
  const read = ctx.makeReader([4, 8], key);
  assert.strictEqual(read(key ^ salt, salt, 1), 4);
}

// Prefer a monotonic clock so wall-clock corrections do not invalidate
// healthy readers. Capture the method once with its original receiver.
{
  let ticks = 0, captures = 0;
  const wallTimes = [0, 2000, 0];
  const monotonic = {get now() { captures++; return now; }};
  function now() { assert.strictEqual(this, monotonic); return ticks++; }
  now.bind = now.call = () => { throw Error('own clock invocation hook used'); };
  const ctx = {performance: monotonic, Date: {now() { return wallTimes.shift(); }}};
  vm.runInNewContext(fixture(), ctx);
  const key = 1234567, salt = 99999;
  const read = ctx.makeReader([4, 8], key);
  assert.strictEqual(read(key ^ salt, salt, 1), 4);
  assert.strictEqual(captures, 1);
  assert(ticks >= 3);
  assert.strictEqual(wallTimes.length, 3);
  Object.defineProperty(monotonic, 'now', {value() { throw Error('replacement clock used'); }});
  assert.strictEqual(read(1 ^ key ^ salt, salt, 2), 8);
}
for (const [start, end] of [[NaN, NaN], [Infinity, Infinity], [2000, 0], [0, Infinity], [Infinity, 0]]) {
  const times = [0, start, end];
  const ctx = {Date: {now() { return times.length ? times.shift() : 0; }}};
  vm.runInNewContext(fixture(), ctx);
  const key = 1234567, salt = 99999;
  const read = ctx.makeReader([4, 8], key);
  assert.throws(() => read(key ^ salt, salt, 1), /Invalid stateful read/);
  assert.throws(() => read(key ^ salt, salt, 2), /Invalid stateful read/);
}


// A recorded live-read call cannot be replayed or moved out of sequence.
// A bad ticket must latch failure, rather than merely advance a cosmetic cursor.
{
  const ctx = {Date: {now: () => 0}};
  vm.runInNewContext(fixture(), ctx);
  const key = 1234567, salt = 99999;
  const read = ctx.makeReader([4, 8], key);
  assert.strictEqual(read(key ^ salt, salt, 1), 4);
  assert.throws(() => read(key ^ salt, salt, 1), /Invalid stateful read/);
  assert.throws(() => read(key ^ salt, salt, 2), /Invalid stateful read/);
}

// Fast-forward counters to their boundaries without billions of lookups.
// Caller and reader must retain the epoch instead of wrapping to old tickets.
{
  const ctx = {Date: {now: () => 0}};
  vm.runInNewContext(fixture(), ctx);
  const key = 1234567, salt = 99999;
  const read = ctx.makeReader([4, 8], key);
  assert.strictEqual(read(key ^ salt, salt, 1), 4);
  ctx.setTurn(0x100000000);
  assert.throws(() => read(key ^ salt, salt, 1), /Invalid stateful read/);
}
{
  const ctx = {Date: {now: () => 0}};
  vm.runInNewContext(fixture({}, 0xFFFFFFFF), ctx);
  assert.strictEqual(ctx.read(2), 9);
  assert(ctx.inspectTurn() >= 0x100000000);
}
{
  const ctx = {Date: {now: () => 0}};
  vm.runInNewContext(fixture(), ctx);
  const key = 1234567, salt = 99999;
  const read = ctx.makeReader([4, 8], key);
  ctx.setTurn(Number.MAX_SAFE_INTEGER - 1);
  assert.strictEqual(read(key ^ salt, salt, Number.MAX_SAFE_INTEGER), 4);
  assert.throws(() => read(key ^ salt, salt, Number.MAX_SAFE_INTEGER + 1), /Invalid stateful read/);
  assert.throws(() => read(key ^ salt, salt, 1), /Invalid stateful read/);
}

// Private position maps and padding must not invoke inherited numeric
// setters. A hook installed after startup previously intercepted every new
// function-local reader, exposing or corrupting its internal state.
for (const options of [{}, {release: true}, {obfuscate: true}]) {
  for (const prototype of ['Array.prototype', 'Object.prototype']) {
    for (const index of [0, 1, 2]) {
      const ctx = vm.createContext({});
      vm.runInContext(fixture(options), ctx);
      vm.runInContext(`Object.defineProperty(${prototype}, '${index}', {
        configurable: true,
        get: function() { throw Error('private storage read intercepted'); },
        set: function() { throw Error('private storage write intercepted'); }
      })`, ctx);
      assert.strictEqual(ctx.read(2), 9);
      assert.strictEqual(ctx.read(-3), 4);
    }
  }
}
console.log('Live stateful value regressions passed');
