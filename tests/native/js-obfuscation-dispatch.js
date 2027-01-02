const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
  const direct = (n int) => n + 1
  @neverinline
  def twice(n int) int { return direct(n) + direct(n) }
  @neverinline
  def descend(n int) int { return n <= 0 ? 0 : n + descend(n - 1) }
  const lifted = (n int) => n * 3
  var startup = twice(2) + descend(2) + lifted(1)
  @rename("ordinary")
  @neverinline
  def lexical(n int) int { return n }
  @export
  def evaluate(n int) int { return lexical(n) + twice(n) }
  @export
  def ready int { return startup }
  @export
  def run(n int) int { return twice(n) + descend(3) + lifted(n) }
  @export
  def callback fn(int) int { return direct }
  @export
  def liftedCallback fn(int) int { return lifted }
`;
for (const options of [{}, {release: true}, {jsStatefulValues: true}, {obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'dispatch.sk', contents: source}], target: 'js', jsObfuscateCalls: true, jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  const code = r.outputs[0].contents;
  // Only a bounded subset is merged; other functions retain ordinary calls.
  assert.match(code, /switch\(/);
  assert.match(code, /function direct\s*\(/);
  const ctx = {};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.ready(), 12);
  assert.strictEqual(ctx.evaluate(4), 14);
  assert.strictEqual(ctx.run(4), 28);
  assert.strictEqual(ctx.run(0), 8);
  assert.strictEqual(ctx.run(-2), -2);
  assert.strictEqual(ctx.callback(), ctx.callback());
  assert.strictEqual(ctx.liftedCallback(), ctx.liftedCallback());
  assert.strictEqual(ctx.callback().length, 1);
  assert.strictEqual(ctx.callback()(7), 8);
  assert.strictEqual(ctx.liftedCallback()(7), 21);
}

// Several groups force forward/cross-group edges through a shuffled table.
// Named pinned functions remain ordinary entries alongside shared bodies.
let many = '';
for (let i = 0; i < 30; i++) {
  many += `@neverinline\ndef stage${i}(n int) int { return ${i ? 'stage' + (i - 1) + '(n)' : 'n'} + 1 }\n`;
}
many += `
  @rename("preserved")
  @neverinline
  def pinned(n int) int { return n + 1 }
  var early = stage29(3)
  @export
  def initial int { return early }
  @export
  def chain(n int) int { return stage29(n) }
  @export
  def named(n int) int { return pinned(n) }
`;
for (const options of [{}, {release: true}, {jsStatefulValues: true}, {obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'groups.sk', contents: many}], target: 'js', jsObfuscateCalls: true, jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  const code = r.outputs[0].contents;
  const ordinary = (code.match(/function stage\d+\s*\(/g) || []).length;
  assert(ordinary >= 20 && ordinary < 30, ordinary);
  assert.match(code, /function preserved\s*\(/);
  const ctx = {};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.initial(), 33);
  assert.strictEqual(ctx.chain(7), 37);
  assert.strictEqual(ctx.chain(-20), 10);
  assert.strictEqual(ctx.chain(2147483647), -2147483619);
  assert.strictEqual(ctx.named(4), 5);
}


// The compiler-generated entry call is a call site too, including argv and
// integer exit-code handling. It must not reference an omitted adapter.
for (const options of [{}, {release: true}, {obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'entry.sk', contents: `
    @neverinline
    def inc(n int) int { return n + 1 }
    @entry
    def main(args List<string>) int { return inc(args.count) }
  `}], target: 'js', jsObfuscateCalls: true, jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  const exits = [];
  vm.runInNewContext(r.outputs[0].contents, {process: {argv: ['node', 'script', 'first', 'second'], exit: n => exits.push(n)}}, {timeout: 2000});
  assert.deepStrictEqual(exits, [3]);
}


// A singleton stays ordinary: a shared dispatcher would only add overhead.
{
  const r = api.compile({inputs: [{name: 'single.sk', contents: `
    @neverinline
    def lonely(n int) int { return n + 3 }
    @export
    def call(n int) int { return lonely(n) }
  `}], target: 'js', jsObfuscateCalls: true, jsMangle: false});
  assert.strictEqual(r.log.text, '');
  const code = r.outputs[0].contents;
  assert.match(code, /function lonely\s*\(/);
  assert.doesNotMatch(code, /switch\(/);
  const ctx = {};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.call(3), 6);
}


// A late Function.prototype.apply hook must not intercept ordinary entries
// that cannot be merged (for example pinned functions).
{
  const r = api.compile({inputs: [{name: 'invoke.sk', contents: many}], target: 'js', jsObfuscateCalls: true, jsMangle: false});
  assert.strictEqual(r.log.text, '');
  const ctx = vm.createContext({});
  vm.runInContext(r.outputs[0].contents, ctx);
  vm.runInContext("Function.prototype.apply=function(){throw Error('apply hook used')}", ctx);
  assert.strictEqual(ctx.chain(7), 37);
  assert.strictEqual(ctx.named(4), 5);
}


// With source mangling disabled, direct eval can inspect other functions in
// the program's lexical scope. Preserve the required named bindings too.
const reflection = `
  @import
  def eval(code string) dynamic
  @neverinline
  def inc(n int) int { return n + 1 }
  @neverinline
  def twice(n int) int { return n * 2 }
  @export
  def run(n int) int { return inc(twice(n)) }
  @export
  def inspect string { return eval("typeof inc") as string }
`;
for (const options of [{}, {release: true}, {obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'reflection.sk', contents: reflection}], target: 'js', jsObfuscateCalls: true, jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  const ctx = {};
  vm.runInNewContext(r.outputs[0].contents, ctx, {timeout: 2000});
  assert.strictEqual(ctx.run(3), 7);
  assert.strictEqual(ctx.inspect(), 'function');
}

// Generic call wrappers must preserve direct eval's access to local bindings.
for (const options of [{}, {release: true}, {obfuscate: true}]) {
  const contents = `
    @import
    def eval<T>(code string) T
    @neverinline
    def lexical(n int) int { return eval<int>("n") }
    @neverinline
    def other(n int) int { return n + 1 }
    @export
    def run(n int) int { return lexical(other(n)) }
  `;
  const r = api.compile({inputs: [{name: 'generic-eval.sk', contents}], target: 'js', jsObfuscateCalls: true, jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  const ctx = {};
  vm.runInNewContext(r.outputs[0].contents, ctx, {timeout: 2000});
  assert.strictEqual(ctx.run(3), 4);
}

console.log('Direct multiplex dispatch regressions passed');
