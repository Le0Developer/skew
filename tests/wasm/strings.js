const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
var saved string

@export
class Holder { var value string
  def new(value string) { self.value = value } }
var owner = Holder.new("initial")
def target Holder { dynamic.host.index()
  return owner }
@export
def concat(a string, b string) string { return a + b }
@export
def equality(a string, b string) bool { return a == b }
@export
def compare(a string, b string) List<bool> { return [(a < b), (a > b), (a <= b), (a >= b)] }
@export
def snapshot(text string, needle string) List<dynamic> {
  return [text.count, text[0], text.get(0), text.slice(1), text.slice(0, 1), text.indexOf(needle), text.lastIndexOf(needle), text.startsWith(needle), text.endsWith(needle), text.toLowerCase, text.toUpperCase, text.repeat(2), text.replaceAll(needle, "/"), text.codeUnits]
}
@export
def split(text string, separator string) List<string> { return text.split(separator) }
@export
def join(separator string, values List<string>) string { return separator.join(values) }
@export
def fromUnits(values List<int>) string { return string.fromCodeUnits(values) }
@export
def points(value string) List<int> { return value.codePoints }
@export
def fromPoint(value int) string { return string.fromCodePoint(value) }
@export
def save(text string) { saved = text }
@export
def load string { return saved }
@export
def churn { for i in 0..100 { var text = ("garbage" + i.toString).repeat(3) } }
@export
def nativeWork(text string) int {
  var result = text.slice(0, text.count)
  result += "native UTF16 literal 7b812e"
  return result.indexOf("UTF16")
}
@export
def indexed(suffix string) string {
  target.value += suffix
  return owner.value
}
`;
for (const target of ['js', 'wasm']) {
  for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
    const result = compiler.compile({target, ...flags, inputs: [{name: 'strings.sk', contents: source}]});
    assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
    const calls = [];
    let indices = 0;
    const context = vm.createContext({host: {index() { indices++; return 0; }}, WebAssembly: {
      Module: WebAssembly.Module,
      Instance: function(module, imports) {
        for (const [name, fn] of Object.entries(imports.host)) {
          if (typeof fn === 'function') imports.host[name] = (...args) => { calls.push(fn.toString()); return fn(...args); };
        }
        return new WebAssembly.Instance(module, imports);
      },
      Tag: WebAssembly.Tag, Exception: WebAssembly.Exception,
    }});
    const code = result.outputs[0].contents;
    vm.runInContext(code, context);
    if (target === 'wasm') assert(!code.includes('native UTF16 literal 7b812e'), 'literals belong in the WASM data segment');
    if (target === 'wasm') {
      const literal = 'static UTF16 😀 \0\ud800';
      const emitted = compiler.compile({target, ...flags, inputs: [{name: 'literal.sk', contents: '@export\ndef literal string { return ' + '"' + literal.replace(/\0/g, '\\0') + '" }'}]});
      assert.deepStrictEqual(emitted.log.diagnostics.filter(d => d.kind === 'error'), [], emitted.log.text);
      let imported;
      const constants = vm.createContext({WebAssembly: {
        Module: function(bytes) { const module = new WebAssembly.Module(bytes); imported = WebAssembly.Module.imports(module); return module; },
        Instance: WebAssembly.Instance,
      }});
      vm.runInContext(emitted.outputs[0].contents, constants);
      assert.strictEqual(constants.literal(), literal);
      assert.strictEqual(imported.length, 0, 'string literals need no JS import');
    }

    for (const [text, needle] of [['ababa', 'ba'], ['A😀B\ud800C\udfff', 'B'], ['ÉΣß', ''], ['\0xyz\0', '\0']]) {
      const actual = context.snapshot(text, needle);
      const expected = [text.length, text.charCodeAt(0), text[0], text.slice(1), text.slice(0, 1), text.indexOf(needle), text.lastIndexOf(needle), text.startsWith(needle), text.endsWith(needle), text.toLowerCase(), text.toUpperCase(), text.repeat(2), text.split(needle).join('/'), Array.from({length: text.length}, (_, i) => text.charCodeAt(i))];
      assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected);
      for (const separator of ['', needle, 'no match']) assert.deepStrictEqual(Array.from(context.split(text, separator)), text.split(separator));
      assert.strictEqual(context.concat(text, text), text + text);
      assert.strictEqual(context.equality(text, text.slice()), true);
      assert.strictEqual(context.equality(text, text + '!'), false);
    }
    assert.strictEqual(context.concat('x', null), 'xnull');
    assert.strictEqual(context.concat(null, 'x'), 'nullx');
    assert.strictEqual(context.equality(null, null), true);
    assert.strictEqual(context.equality(null, ''), false);
    for (const [a, b] of [['a', 'b'], ['😀', '\uffff'], [null, 'foo'], ['', null]]) {
      const comparison = Number(b < a) - Number(b > a);
      assert.deepStrictEqual(Array.from(context.compare(a, b)), [comparison < 0, comparison > 0, comparison <= 0, comparison >= 0]);
    }
    assert.strictEqual(context.join('😀', ['a', 'b', 'c']), 'a😀b😀c');
    assert.strictEqual(context.join('-', ['a', null, undefined, 'b']), 'a---b');
    assert.strictEqual(context.join(null, ['a', 'b']), 'anullb');
    assert.strictEqual(context.fromUnits([0, 0xd800, 0xdc00, 0xffff]), '\0\ud800\udc00\uffff');
    assert.strictEqual(context.fromPoint(0x1f600), '😀');
    assert.deepStrictEqual(Array.from(context.points('A😀B')), [65, 0x1f600, 66]);
    const big = 'ab😀\ud800'.repeat(20000);
    context.save(big);
    const holder = new context.Holder(big);
    for (let i = 0; i < 5; i++) { context.churn(); assert.strictEqual(context.load(), big); assert.strictEqual(holder.value, big); }
    assert.strictEqual(context.indexed('X'), 'initialX');
    assert.strictEqual(indices, 1);
    calls.length = 0;
    assert.strictEqual(context.nativeWork('hello'), 12);
    if (target === 'wasm') assert(calls.every(body => !/toJSString|fromJSString|charCodeAt|\.slice\(|\.indexOf\(/.test(body)), 'core string work must not convert through JS strings');
    console.log(target + ' ' + JSON.stringify(flags) + ' native string tests passed');
  }
}
