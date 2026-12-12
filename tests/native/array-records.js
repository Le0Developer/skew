// Runtime and representation checks for private scalar records.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const {execFileSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-array-records-'));
function compile(source, flags) {
  const input = path.join(dir, 'input.sk');
  const output = path.join(dir, 'output.js');
  fs.writeFileSync(input, source);
  try {
    execFileSync(process.execPath, [compiler, input, '--output-file=' + output, ...flags], {stdio: 'pipe'});
  } catch (error) {
    throw new Error(error.stdout.toString() + error.stderr.toString());
  }
  const code = fs.readFileSync(output, 'utf8');
  const context = {};
  vm.runInNewContext(code, context);
  return {code, context};
}
const color = 'class Color { var r int\n var g int\n var b int }';
try {
  for (const flags of [[], ['--release']]) {
    const baseline = compile(`${color}\n@export\ndef result int { return Color.new(1, 2, 3).g }`, flags);
    assert(/\bnew\b/.test(baseline.code), baseline.code);
    assert.strictEqual(baseline.context.result(), 2);
  }
  for (const flags of [['--js-array-records'], ['--release', '--js-array-records']]) {
    const {code, context} = compile(`${color}
      var calls = 0
      def next int { calls++
 return calls }
      @export
      def result int {
        var a = Color.new(next, next, next)
        var alias = a
        alias.g += 10
        a = alias
        var other = Color.new(1, 12, 3)
        if a != alias || a == other || a == null { return -1 }
        return a.r * 100 + a.g * 10 + a.b
      }`, flags);
    assert(!/\bnew\b/.test(code), code);
    assert(/\[0\]/.test(code), code);
    assert.strictEqual(context.result(), 223);

    // Instances can be captured without changing reference semantics.
    const captured = compile(`${color}
      @export
      def result int {
        var a = Color.new(1, 2, 3)
        var read = => a.g
        a.g = 7
        return read()
      }`, flags);
    assert(!/\bnew\b/.test(captured.code), captured.code);
    assert.strictEqual(captured.context.result(), 7);

    const mixed = compile(`class Value {
      var label string
      var enabled bool
      var amount double
    }
    @export\ndef result string {
      var x = Value.new("color", true, 1.5)
      if x.enabled && x.amount == 1.5 { return x.label }
      return "bad"
    }`, flags);
    assert(!/\bnew\b/.test(mixed.code), mixed.code);
    assert.strictEqual(mixed.context.result(), 'color');

    // Public signatures, containers, and dynamic escapes must retain objects.
    for (const body of [
      '@export\ndef result Color { return Color.new(1, 2, 3) }',
      '@export\ndef result dynamic { return Color.new(1, 2, 3) }',
      '@export\ndef result List<Color> { return [Color.new(1, 2, 3)] }',
      '@export\nvar result = Color.new(1, 2, 3)',
      '@export\ndef result dynamic { var x dynamic = Color.new(1, 2, 3)\n return x }',
      '@export\ndef result dynamic { var x = Color.new(1, 2, 3)\n return => x }'
    ]) {
      const test = compile(`${color}\n${body}`, flags);
      assert(/\bnew\b/.test(test.code), test.code);
      let value = typeof test.context.result === 'function' ? test.context.result() : test.context.result;
      if (typeof value === 'function') value = value();
      if (Array.isArray(value)) value = value[0];
      assert(!Array.isArray(value), test.code);
      assert.strictEqual(Object.keys(value).length, 3);
    }

    const checked = compile(`${color}
      @export\ndef result(x dynamic) bool { return x is Color }
      @export\ndef make dynamic { return Color.new(1, 2, 3) }`, flags);
    assert(checked.context.result(checked.context.make()));
    assert(!checked.context.result([1, 2, 3]));

    const exported = compile(`@export\n${color}`, flags);
    assert(!Array.isArray(new exported.context.Color(1, 2, 3)));

    const constructor = compile(`class Value {
      var x int
      def new(x double) { self.x = x as int }
    }
    @export\ndef result int { return Value.new(3.9).x }`, flags);
    assert(/\bnew\b/.test(constructor.code), constructor.code);
    assert.strictEqual(constructor.context.result(), 3);

    const effects = compile(`var calls = 0
      class Value { var x int
 def new(x int) { calls++
 self.x = x } }
      @export\ndef result int { var x = Value.new(5)
 return x.x + calls }`, flags);
    assert(/\bnew\b/.test(effects.code), effects.code);
    assert.strictEqual(effects.context.result(), 6);
  }
  console.log('Private array record tests passed (debug and release)');
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
