const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
  @import
  def mark(s string) string
  @export
  def make dynamic {
    return {"firstHiddenKey": mark("alpha"), "__proto__": mark("literal"), "constructor": mark("ctor")}
  }
`;
for (const options of [{}, {release: true}, {obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'keys.sk', contents: source}], target: 'js', jsObfuscateStrings: true, ...options});
  assert.strictEqual(r.log.text, '');
  const code = r.outputs[0].contents;
  assert(!code.includes('firstHiddenKey'), code);
  const events = [];
  const ctx = {mark(s) { events.push(s); return s; }};
  vm.runInNewContext(code, ctx);
  const object = ctx.make();
  assert.deepStrictEqual(Object.keys(object), ['firstHiddenKey', 'constructor']);
  assert(!Object.prototype.hasOwnProperty.call(object, '__proto__'));
  assert.strictEqual(object.firstHiddenKey, 'alpha');
  assert.strictEqual(object.constructor, 'ctor');
  assert.deepStrictEqual(events, ['alpha', 'literal', 'ctor']);
}
// Dynamic prototype literals are intentional in the inheritance fallback.
// Computed ordinary keys must not change the special __proto__ semantics.
for (const options of [{}, {release: true}, {jsObfuscateStrings: true}, {obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'proto.sk', contents: '@export\ndef make(proto dynamic) dynamic { return {"__proto__": proto, "firstHiddenKey": "value"} }'}], target: 'js', ...options});
  assert.strictEqual(r.log.text, '');
  const ctx = {};
  vm.runInNewContext(r.outputs[0].contents, ctx);
  const proto = {inherited: 7};
  const object = ctx.make(proto);
  assert.strictEqual(Object.getPrototypeOf(object), proto);
  assert.strictEqual(object.inherited, 7);
  assert.strictEqual(object.firstHiddenKey, 'value');
}

// The runtime intentionally uses a prototype literal when Object.create is
// unavailable. Obfuscated keys must preserve inheritance in that path too.
for (const options of [{jsObfuscateStrings: true}, {release: true, obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'inheritance.sk', contents: `
    class Base {
      var value int
      @export
      def read int { return value }
    }
    @export
    class Derived : Base { def new(n int) { super(n) } }
  `}], target: 'js', ...options});
  assert.strictEqual(r.log.text, '');
  const ctx = vm.createContext({});
  vm.runInContext('Object.create=void 0', ctx);
  vm.runInContext(r.outputs[0].contents, ctx);
  assert.strictEqual(new ctx.Derived(9).read(), 9);
}


// Full obfuscation must not ship explanatory source comments by default.
// Explicitly retained annotation comments follow the existing minifier rule.
for (const emitComments of [false, true]) {
  const r = api.compile({inputs: [{name: 'comments.sk', contents: `
    # ImplementationDetailLeak
    #@license KeepNotice
    @export
    def run int { return 7 }
  `}], target: 'js', obfuscate: true, jsMinify: false, emitComments});
  assert.strictEqual(r.log.text, '');
  const code = r.outputs[0].contents;
  assert(!code.includes('ImplementationDetailLeak'), code);
  assert.strictEqual(code.includes('@license KeepNotice'), emitComments);
  const ctx = {};
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.run(), 7);
}


for (const options of [{jsStripComments: true}, {obfuscate: true, jsStripComments: false}]) {
  const r = api.compile({inputs: [{name: 'override.sk', contents: '# ImplementationDetailLeak\n@export\ndef run int { return 7 }'}], target: 'js', jsMinify: false, ...options});
  assert.strictEqual(r.log.text, '');
  assert.strictEqual(r.outputs[0].contents.includes('ImplementationDetailLeak'), !options.jsStripComments);
}
// Capture the decoder primitive before application code or later hooks run,
// even when the first encrypted string is not read until an exported call.
for (const options of [{jsObfuscateStrings: true}, {release: true, obfuscate: true}]) {
  const r = api.compile({inputs: [{name: 'decoder-hook.sk', contents: `
    @export
    def read string { return "private-message-\\0-🚀" }
  `}], target: 'js', ...options});
  assert.strictEqual(r.log.text, '');
  for (const hook of [
    'String.fromCharCode=function(){throw Error("decoder intercepted")}',
    'String.prototype.constructor={fromCharCode:function(){throw Error("constructor intercepted")}}',
    'Function.prototype.bind=function(){throw Error("bind intercepted")}',
  ]) {
    const ctx = vm.createContext({});
    vm.runInContext(r.outputs[0].contents, ctx);
    vm.runInContext(hook, ctx);
    assert.strictEqual(ctx.read(), 'private-message-\u0000-🚀');
    assert.strictEqual(ctx.read(), 'private-message-\u0000-🚀');
  }
}
// Runtime helpers also introduce encoded property names (such as Math.imul)
// when the source itself contains no strings or dotted accesses.
for (const jsMangle of [false, true]) {
  const r = api.compile({inputs: [{name: 'synthetic-strings.sk', contents: '@export\ndef times(x int, y int) int { return x * y }'}], target: 'js', jsObfuscateStrings: true, jsMangle});
  assert.strictEqual(r.log.text, '');
  const ctx = {};
  vm.runInNewContext(r.outputs[0].contents, ctx);
  assert.strictEqual(ctx.times(2147483647, 3), 2147483645);
}
console.log('String key obfuscation regressions passed');
