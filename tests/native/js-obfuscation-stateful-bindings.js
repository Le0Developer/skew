const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function emit(contents, options = {}) {
  const result = api.compile({target: 'js', inputs: [{name: 'bindings.sk', contents}], jsStatefulValues: true, ...options});
  assert.strictEqual(result.log.text, '', result.log.text);
  return result.outputs[0].contents;
}
const source = `
  @export
  def collect(root dynamic) int {
    var context = root
    var body = context.body
    var count = 123
    return context.value + body.value + count
  }
`;
const plain = emit(source, {jsStatefulValues: false});
assert.match(plain, /var context = root/);
for (const options of [{}, {release: true}, {obfuscate: true}, {obfuscate: true, release: true}]) {
  const code = emit(source, options);
  const ctx = {};
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.collect({value: 7, body: {value: 11}}), 141);
  assert.strictEqual(ctx.collect({value: 3, body: {value: 5}}), 131);
  // This is a binding transformation, not wrapping a constant array.
  assert.doesNotMatch(code, /var context = root/);
  assert.doesNotMatch(code, /var body = context\.body/);
  assert.doesNotMatch(code, /var count = /);
  assert.doesNotMatch(code, /Invalid stateful read/);
}

// Every invocation of an escaping closure gets a fresh finite sequence.
const closures = emit(`
  @export
  def make(root dynamic) fn(int) int {
    var captured = root
    return (n int) => captured.value + n + captured.body.value
  }
`);
const c = {};
assert.doesNotMatch(closures, /return captured\.value/);
vm.runInNewContext(closures, c);
const first = c.make({value: 7, body: {value: 11}});
const second = c.make({value: 3, body: {value: 5}});
assert.strictEqual(first(1), 19);
assert.strictEqual(first(2), 20);
assert.strictEqual(second(3), 11);
assert.strictEqual(first(4), 22);

// Existing arrays retain their representation and ordinary indexing.
const arrays = emit(`@export
  def read(items List<int>, n int) int { return items[n] }`);
const a = {};
vm.runInNewContext(arrays, a);
assert.strictEqual(a.read([7, 11], 1), 11);
assert.strictEqual(a.read([7, 11], 0), 7);
assert.match(arrays, /\[[^\]]+\]/);

// Branches, short circuits, loop-carried variables, mutable captures,
// reentrant calls, and exceptions must not shift a later live read.
const control = `
  @export
  def branch(flag bool, n int) int {
    var a = n
    if flag { a += 7 }
    return a
  }
  @export
  def shortCircuit(flag bool, root dynamic) bool {
    return flag && root.accepted
  }
  @export
  def loop(n int) int {
    var sum = 0
    for i in 0..n { sum += i }
    return sum
  }
  @neverinline
  def recursive(n int) int {
    if n <= 0 { return 1 }
    return n + recursive(n - 1)
  }
  @export
  def recurse(n int) int { return recursive(n) }
  @export
  def mutable(n int) int {
    var read = => n
    n += 3
    return read() + n
  }
  @export
  def recover(root dynamic) int {
    var n = 7
    try { root.fail() } catch { n = 9 }
    return n
  }
`;
for (const options of [{}, {release: true}, {obfuscate: true}, {obfuscate: true, release: true}]) {
  const ctx = {};
  vm.runInNewContext(emit(control, options), ctx);
  assert.strictEqual(ctx.branch(true, 5), 12);
  assert.strictEqual(ctx.branch(false, 5), 5);
  assert.strictEqual(ctx.shortCircuit(false, null), false);
  let gets = 0;
  assert.strictEqual(ctx.shortCircuit(true, {get accepted() { gets++; return true; }}), true);
  assert.strictEqual(gets, 1);
  assert.strictEqual(ctx.loop(7), 21);
  assert.strictEqual(ctx.recurse(4), 11);
  assert.strictEqual(ctx.mutable(5), 16);
  assert.strictEqual(ctx.recover({fail() { throw Error('source'); }}), 9);
  assert.strictEqual(ctx.recover({fail() {}}), 7);
}
for (const name of ['eval', 'evaluate']) {
  const contents = `
    @import
    ${name === 'eval' ? '' : '@rename("eval")'}
    def ${name}(code string) dynamic
    @export
    def lexical(n int) dynamic { var local = n + 1
      if local < 0 { return local }
      return ${name}("local") }
  `;
  const ctx = {};
  const code = emit(contents);
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.lexical(7), 8);
  assert.match(code, /var local =/);
}
console.log('Stateful local and upvalue promotion regressions passed');
