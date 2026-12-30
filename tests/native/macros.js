const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {execFileSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const api = require(path.resolve(process.argv[3] || 'out/skew-api.js')).create();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-macros-'));
const input = path.join(dir, 'input.sk');
const plugin = path.join(dir, 'plugin.cjs');
const binary = Buffer.from([0, 0xff, 13, 10, 0x80]);
const text = '  héllo 🌱\r\n';
const digest = crypto.createHash('sha384').update(binary).digest('base64');

function compile(contents, options = {}) {
  return api.compile({target: 'js', inputs: [{name: 'src/input.sk', contents}], ...options});
}

try {
  fs.writeFileSync(path.join(dir, 'data.bin'), binary);
  fs.writeFileSync(path.join(dir, 'style.css'), text);
  fs.writeFileSync(plugin, `
    const fs = require('fs')
    const path = require('path')
    exports.embed = name => fs.readFileSync(path.join(__dirname, name), 'utf8')
    exports.embedBytes = name => fs.readFileSync(path.join(__dirname, name))
    exports.hash = data => require('crypto').createHash('sha384').update(data).digest('base64')
    exports.trim = text => text.trim()
    exports.add = n => 'x + ' + n
  `);
  fs.writeFileSync(input, `
    @comptime
    @import
    def embed(name string) string

    @comptime
    @import
    def embedBytes(name string) bytes

    @comptime
    @import
    def hash(data bytes) string

    @comptime
    @import
    def trim(text string) string

    @macro
    @import
    def add(n int) int

    @comptime
    def sum(data bytes) int {
      var result = 0
      for value in data { result += value }
      return result
    }

    @macro
    def size(value string) int { return value.count.toString + " + 1" }

    const FILE = embedBytes("data.bin")
    const KEY = ""
    @export
    def raw bytes { return FILE }
    @export
    def css string { return trim(embed("style.css")) }
    @export
    def integrity string { return hash(embedBytes("data.bin")) }
    @export
    def amount(x int) int { return add(1 + 2) + size(KEY) + sum(FILE) }
  `);
  for (const release of [false, true]) {
    const output = path.join(dir, release ? 'release.js' : 'debug.js');
    execFileSync(process.execPath, [compiler, input, '--output-file=' + output, '--allow-comptime',
      '--macros=' + plugin, '--define:KEY=build-only', ...(release ? ['--release'] : [])]);
    const code = fs.readFileSync(output, 'utf8');
    assert.doesNotMatch(code, /build-only|createHash|data\.bin|style\.css/);
    const mod = require(output);
    assert.deepStrictEqual(mod.raw(), new Uint8Array(binary));
    assert.strictEqual(mod.integrity(), digest);
    assert.strictEqual(mod.css(), text.trim());
    assert.strictEqual(mod.amount(7), 7 + 3 + 11 + 255 + 13 + 10 + 128);
  }

  const expression = compile(`
    @macro
    def addOne(value int) int { return value.toString + " + 1" }
    @export
    def f int { return addOne(987) }
  `, {allowComptime: true, release: true});
  assert.strictEqual(expression.log.text, '');
  assert.match(expression.outputs[0].contents, /987\s*\+\s*1/);

  for (const target of ['ts', 'c++', 'c#', 'wasm']) {
    const generated = compile(`
      @comptime
      @import
      def embed(name string) string
      @comptime
      @import
      def embedBytes(name string) bytes
      @comptime
      def upper(text string) string { return text.toUpperCase }
      @export
      def title string { return upper(embed("title")) }
      @export
      def data bytes { return embedBytes("data") }
    `, {target, allowComptime: true, macros: {embed: () => 'hello', embedBytes: () => binary}});
    assert.strictEqual(generated.log.text, '');
    assert.ok(generated.outputs.length);
  }

  for (const n of [4, 6]) {
    const registry = compile(`
      namespace style {
        @comptime
        var rules StringMap<string> = {}
        @comptime
        def register(key string, rule string) string {
          rules[key] = rule
          return key
        }
        @comptime(1)
        def gen string {
          var css = ""
          for key in rules.keys { css += "." + key + "{" + rules[key] + "}" }
          return css
        }
      }
      @comptime
      def wrap(css string) string { return "[" + css + "]" }
      const css = style.gen
      const sheet = wrap(css)
      @export
      def result string { return sheet + cls }
      const cls = style.grid.gridCols(${n})
      namespace style.grid {
        @comptime
        def gridCols(n int) string { return register("c" + n.toString, "columns:" + n.toString) }
      }
    `, {allowComptime: true});
    assert.strictEqual(registry.log.text, '');
    const output = {};
    Function(registry.outputs[0].contents).call(output);
    assert.strictEqual(output.result(), `[.c${n}{columns:${n}}]c${n}`);
    assert.doesNotMatch(registry.outputs[0].contents, /rules|register|gridCols/);
  }

  const fluentSource = `
    @comptime
    var rules StringMap<string> = {}
    @comptime
    def add(s Style, key string, value string) Style {
      rules[key] = value
      return ((s as string) + key) as Style
    }
    type Style : string {
      @comptime
      def grid Style { return add(self, "a", "display:grid") }
      @comptime
      def gridCols(n int) Style { return gridCols(n.toString) }
      @comptime
      def gridCols(n string) Style { return add(self, " b", "columns:" + n) }
      @comptime
      def text string { return self as string }
    }
    @comptime(1)
    def gen string { return rules["a"] + "," + rules[" b"] }
    const style = "" as Style
    const classes = style.grid.gridCols(4)
    @export
    def result string { return classes.text + ":" + gen }
    @export
    def other string { return style.gridCols("4") as string }
  `;
  const fluent = compile(fluentSource, {allowComptime: true});
  assert.strictEqual(fluent.log.text, '');
  const styles = {};
  Function(fluent.outputs[0].contents).call(styles);
  assert.strictEqual(styles.result(), 'a b:display:grid,columns:4');
  assert.strictEqual(styles.other(), ' b');
  assert.doesNotMatch(fluent.outputs[0].contents, /gridCols|rules|\.grid\b/);

  for (const target of ['ts', 'c++', 'c#', 'wasm']) {
    const build = compile(fluentSource, {target, allowComptime: true});
    assert.strictEqual(build.log.text, '');
    assert.ok(build.outputs.length);
  }

  const splitStyle = [
    {name: 'style.sk', contents: `
      namespace ui {
        type Style = string
        const style = "" as Style
      }
      @export
      def result string { return ui.style.grid.gridCols(4).text }
    `},
    {name: 'grid.sk', contents: `
      type ui.Style {
        @comptime
        def grid Style { return append("grid") }
        @comptime
        def gridCols(n int) Style { return append(" cols-" + n.toString) }
      }
    `},
    {name: 'helpers.sk', contents: `
      namespace ui {
        type Style {
          @comptime
          def append(s string) Style { return ((self as string) + s) as Style }
          @comptime(1)
          def text string { return self as string }
        }
      }
    `},
  ];
  for (const inputs of [splitStyle, splitStyle.slice().reverse()]) {
    const build = compile('', {inputs, allowComptime: true});
    assert.strictEqual(build.log.text, '');
    const output = {};
    Function(build.outputs[0].contents).call(output);
    assert.strictEqual(output.result(), 'grid cols-4');
    assert.doesNotMatch(build.outputs[0].contents, /gridCols|append/);
  }

  const partial = compile(`
    type Scale : int {
      @comptime
      def by(n int) Scale { return ((self as int) * n) as Scale }
    }
    type Scale {
      @macro
      def literal int { return (self as int).toString }
    }
    @export
    def result int { return (2 as Scale).by(3).literal }
  `, {allowComptime: true});
  assert.strictEqual(partial.log.text, '');
  const scale = {};
  Function(partial.outputs[0].contents).call(scale);
  assert.strictEqual(scale.result(), 6);

  const wrapped = compile(`
    type Label = string
    namespace ui {
      type Size : int {
        @comptime(1)
        def inc Size { return ((self as int) + 1) as Size }
        @comptime
        def times(n int) int { return (self as int) * n }
        @macro
        def literal int { return (self as int).toString }
      }
    }
    @comptime
    def label(n int) Label { return n.toString as Label }
    @comptime
    def label(s string) Label { return ("=" + s) as Label }
    @export
    def result string {
      const size = 3 as ui.Size
      return (label(size.inc.times(2)) as string) + (label("x") as string) + size.literal.toString
    }
  `, {allowComptime: true});
  assert.strictEqual(wrapped.log.text, '');
  const labels = {};
  Function(wrapped.outputs[0].contents).call(labels);
  assert.strictEqual(labels.result(), '8=x3');

  const files = [
    {name: 'sheet.sk', contents: `
      @comptime
      var count = 0
      @comptime(1)
      def gen int { return count }
      @comptime
      def increment int {
        count += 1
        return count
      }
      @comptime
      def doubleIt(n int) int { return n * 2 }
      @macro(1)
      def readCount int { return "gen" }
      @export
      def total double { return doubleIt(readCount) }
      @export
      def converted double { return gen }
    `},
    {name: 'other.sk', contents: 'const x = increment\nconst y = increment'},
  ];
  for (const inputs of [files, files.slice().reverse()]) {
    const build = compile('', {inputs, allowComptime: true});
    assert.strictEqual(build.log.text, '');
    const output = {};
    Function(build.outputs[0].contents).call(output);
    assert.strictEqual(output.total(), 4);
    assert.strictEqual(output.converted(), 2);
  }

  const events = [];
  const phases = compile(`
    @macro(2)
    @import
    def last string
    @comptime
    @import
    def middle string
    @comptime(-1)
    @import
    def first string
    @export
    def value string { return last + middle + first }
  `, {macros: {
    first() { events.push(-1); return 'a' },
    middle() { events.push(0); return 'b' },
    last() { events.push(2); return '"c"' },
  }});
  assert.strictEqual(phases.log.text, '');
  assert.deepStrictEqual(events, [-1, 0, 2]);

  const result = compile(`
    @macro
    @import
    def asset string
    @comptime
    @import
    def embed(name string) string
    @export
    def f string { return asset + embed("a") }
  `, {macros: {embed: name => name === 'a' ? text : '', asset: () => 'embed("a")'}});
  assert.strictEqual(result.log.text, '');
  const exports = {};
  Function(result.outputs[0].contents).call(exports);
  assert.strictEqual(exports.f(), text + text);

  for (const [source, options, pattern] of [
    ['class S {\n@comptime\ndef get int { return 1 }\n}', {allowComptime: true}, /wrapped primitive/],
    ['type S : List<int> {\n@comptime\ndef get int { return 1 }\n}', {allowComptime: true}, /wrapped primitive/],
    ['type S : string {\n@comptime\ndef get string { return self as string }\n}\ndef f(s S) string { return s.get }', {allowComptime: true}, /constant receiver/],
    ['@comptime(1)\ndef flag bool { return true }\nif flag { const x = 1 }', {allowComptime: true}, /later phase/],
    ['@comptime\nvar x = 1', {}, /allow-comptime/],
    ['@comptime\nvar x = 1\ndef f int { return x }', {allowComptime: true}, /not declared/],
    ['@macro(1)\ndef late int { return "early" }\n@comptime\ndef early int { return 1 }\nconst x = late', {allowComptime: true}, /earlier phase/],
    ['def f string { return embed("a") }', {macros: {embed: () => text}}, /not declared/],
    ['def f bytes { return embedBytes("a") }', {}, /not declared/],
    ['@comptime\n@import\ndef embed(path string) string\ndef f string { return embed("a") }', {}, /Missing build function/],
    ['@comptime\n@import\ndef embed(path string) string\ndef f(x string) string { return embed(x) }', {macros: {embed: () => text}}, /constant argument/],
    ['@comptime\ndef f int { return 1 }', {}, /allow-comptime/],
    ['@comptime\n@import\ndef m int\ndef f int { return m }', {}, /Missing build function/],
    ['@comptime\n@import\ndef m int\ndef f int { return m }', {macros: {m: () => 1.5}}, /did not return int/],
    ['@macro\n@import\ndef m int\ndef f int { return m }', {macros: {m: () => '"oops"'}}, /Cannot convert/],
    ['@macro\n@import\ndef m int\ndef f int { return m }', {macros: {m: () => 'm'}}, /expansion limit/],
  ]) {
    const failure = compile(source, options);
    assert.match(failure.log.text, pattern);
    assert.strictEqual(failure.outputs.length, 0);
  }
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
