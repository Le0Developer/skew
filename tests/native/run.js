// Runtime regressions: node tests/native/run.js [compiler]
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const {execFileSync} = require('child_process');
const root = path.resolve(__dirname, '../..');
const compiler = path.resolve(process.argv[2] || path.join(root, 'skewc.js'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-jsclass-'));
function compile(source, flags = []) {
  const input = path.join(dir, 'input.sk');
  const output = path.join(dir, 'output.js');
  fs.writeFileSync(input, source);
  execFileSync(process.execPath, [compiler, input, '--output-file=' + output, ...flags], {stdio: 'pipe'});
  return fs.readFileSync(output, 'utf8');
}
try {
  for (const flags of [[], ['--release'], ['--obfuscate'], ['--release', '--obfuscate']]) {
    const code = compile(fs.readFileSync(path.join(__dirname, 'classes.sk'), 'utf8'), flags);
    let last;
    class NativeBase {
      constructor(x, y) { last = [x, y]; }
      verify() { return last[0]; }
    }
    const context = {EventTarget, NativeBase, LegacyBase: function() {}, nativeReady() {
      assert.deepStrictEqual(last, [10, 'argument']);
      return 42;
    }};
    vm.runInNewContext(code, context);
    const direct = new context.NativeEvents(4);
    assert(direct instanceof EventTarget);
    assert.strictEqual(direct.read(), 9);
    let fired = false;
    direct.addEventListener('test', () => { fired = true; });
    direct.dispatchEvent(new Event('test'));
    assert(fired);
    for (const Type of [context.MoreEvents, context.DefaultEvents]) {
      const indirect = new Type(4);
      assert(indirect instanceof context.NativeEvents);
      assert(indirect instanceof context.MoreEvents);
      assert(indirect instanceof EventTarget);
      assert.strictEqual(indirect.read(), 11);
      assert.strictEqual(indirect.total(), 32);
    }
    const overridden = new context.OverrideEvents(4);
    assert(overridden instanceof context.MoreEvents);
    assert.strictEqual(overridden.total(), 35);
    const args = new context.Arguments(9);
    assert(args instanceof NativeBase);
    assert.strictEqual(args.read(), 42);
    assert.strictEqual(args.verify(), 10);
    assert(new context.Legacy() instanceof context.LegacyBase);
    assert(!/Reflect\.construct/.test(code));
  }
  for (const flags of [[], ['--release'], ['--obfuscate'], ['--release', '--obfuscate']]) {
    const code = compile(fs.readFileSync(path.join(__dirname, 'overloads.sk'), 'utf8'), flags);
    const context = {EventTarget};
    vm.runInNewContext(code, context);
    assert.strictEqual(context.overloadResult(), 25);
    const instance = new context.FromOverload();
    assert(instance instanceof EventTarget);
    assert(instance instanceof context.FromOverload);
    assert.strictEqual(instance.result(), 8);
  }
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = compile(fs.readFileSync(path.join(__dirname, 'shuffle.sk'), 'utf8'), ['--release', '--shuffle-argument-order']);
    let next = 0;
    const context = {EventTarget, next() { return ++next; }};
    vm.runInNewContext(code, context);
    const instance = new context.Shuffled();
    assert(instance instanceof EventTarget);
    assert.strictEqual(instance.readPair(), 102);
    assert.strictEqual(next, 2);
  }
  const ordinary = compile('@export\nclass Plain {}\n');
  assert(!/class extends|\bclass\s/.test(ordinary));
  assert(/function\(/.test(ordinary));
  const imported = compile('@import\nclass Base { def new }\n@export\nclass Child : Base { def new { super } }');
  assert(/Base\.call\(this\)/.test(imported));
  for (const source of [
    '@jsclass\nclass Local {}',
    '@jsclass\nnamespace Space {}',
    '@import\n@jsclass\ndef fn',
    '@import\nclass Imported { @jsclass\n def new }',
    '@jsclass\ninterface Face {}',
    '@jsclass\nvar value = 0'
  ]) {
    assert.throws(() => compile(source), error => /Cannot use the annotation "@jsclass"/.test((error.stdout.toString() + error.stderr.toString())));
  }
  const disabled = compile('@jsclass if false\n@export\nclass Plain {}');
  assert(!/class extends/.test(disabled));
  console.log('Native JavaScript inheritance runtime tests passed (debug and release)');
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
