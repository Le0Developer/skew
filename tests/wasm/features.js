// Cross-backend coverage for the unchanged language constructs used by SDKs.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const {execFileSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const input = path.join(__dirname, 'features.sk');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-wasm-features-'));
async function exercise(code) {
  const labels = [];
  let objectReads = 0, keyReads = 0;
  const context = vm.createContext({
    EventTarget, Event, Promise,
    host: {
      fail() { throw new Error('host'); },
      throwValue(value) { throw value; },
      label(value) { labels.push(value); return value; },
      getObject(value) { objectReads++; return value; },
      getKey() { keyReads++; return 'value'; },
    },
  });
  context.module = {exports: context};
  context.exports = context;
  vm.runInContext(code, context);
  const errorType = vm.runInContext('Error', context);
  const error = new context.ClapError('bad', 42);
  assert(error instanceof errorType);
  assert(error instanceof context.ClapError);
  assert.strictEqual(error.message, 'bad');
  assert.strictEqual(error.code, 42);
  assert.strictEqual(error.toString(), 'Error: bad:42');
  const ownMessage = new context.OwnMessageError();
  assert.strictEqual(ownMessage.message, 'own');
  assert.strictEqual(ownMessage.name, 'Custom');
  assert.strictEqual(ownMessage.toString(), 'Custom: own');
  assert(Object.keys(error).includes('code'));
  const child = new context.MoreError();
  assert(child instanceof context.ClapError);
  assert(child instanceof errorType);
  assert.strictEqual(child.message, 'more');
  assert.strictEqual(child.extra, 10);
  assert.strictEqual(context.isClap(error), true);
  assert.strictEqual(context.isClap(new errorType()), false);
  assert.strictEqual(context.isClap({}), false);
  assert.strictEqual(context.isNative(error), true);
  assert.strictEqual(context.isNative({}), false);
  assert.strictEqual(context.isCode(1), true);
  assert.strictEqual(context.isCode(1.5), false);
  assert.strictEqual(context.isCode('1'), false);
  const widget = new context.Widget();
  assert(widget instanceof EventTarget);
  widget.watch();
  widget.send(new Event('ping'));
  widget.send(new Event('ping'));
  assert.strictEqual(widget.count, 2);

  const first = context.makeCounter(4), second = context.wrappedCounter(10);
  assert.strictEqual(typeof first, 'function');
  assert.deepStrictEqual([first(), first(), second()], [5, 6, 11]);
  assert.strictEqual(context.apply(x => x + 7, 5), 12);
  assert.strictEqual(context.wrappedApply(x => x * 2, 6), 12);
  assert.strictEqual(context.recursive(5), 120);
  for (const [name, expected] of [
    ['loopCallbacks', [3, 3, 3]], ['listCallbacks', [6, 6, 6]],
    ['manualLoopCallbacks', [3, 3, 3]],
  ]) {
    const callbacks = context[name]();
    assert.deepStrictEqual(Array.from(callbacks, fn => fn()), expected, name);
  }
  assert.deepStrictEqual({...context.popup(5)}, {left: 5, top: 6});
  assert.deepStrictEqual({...context.popup(0)}, {left: 0, top: 0});
  assert.deepStrictEqual(['invalid', 'expired', 'busy', 'other'].map(context.errorCode), [1, 1, 2, 3]);
  assert.strictEqual(context.switchLoop(), 2);
  assert.strictEqual(context.switchEffects(1), 'match');
  assert.deepStrictEqual(labels.splice(0), [1, 1]);
  assert.strictEqual(context.switchEffects(2), 'match');
  assert.deepStrictEqual(labels.splice(0), [2, 1, 2]);
  assert.strictEqual(context.switchEffects(3), 'default');
  assert.deepStrictEqual(labels.splice(0), [3, 1, 2]);
  assert.strictEqual(context.finallyOverrides(), 2);
  assert.strictEqual(context.finallyCatchesThrow(), 6);
  const dictionary = context.dictionary(5);
  assert.strictEqual(Object.getPrototypeOf(dictionary), null);
  assert.strictEqual(dictionary.value, 5);
  const compound = {value: 5};
  assert.strictEqual(context.compound(compound), compound);
  assert.strictEqual(compound.value, 7);
  assert.strictEqual(objectReads, 1);
  assert.strictEqual(keyReads, 1);
  assert.deepStrictEqual(Array.from(context.catchBindings(), fn => fn()), ['0', '1', '2']);
  assert.deepStrictEqual(Array.from(context.valueTypes(4)), [true, true, false, false, false]);
  assert.deepStrictEqual(Array.from(context.valueTypes(1.5)), [false, true, false, false, false]);
  assert.deepStrictEqual(Array.from(context.valueTypes('x')), [false, false, true, false, false]);
  assert.deepStrictEqual(Array.from(context.valueTypes(false)), [false, false, false, true, false]);
  assert.deepStrictEqual(Array.from(context.valueTypes(first)), [false, false, false, false, true]);
  // Match JS instanceof Function when the supplied function is from another realm.
  assert.deepStrictEqual(Array.from(context.valueTypes(() => 0)), [false, false, false, false, false]);
  assert.deepStrictEqual([0, 1, 2].map(context.caught), [42, 9, 1]);
  assert.strictEqual(context.getEvents(), 'f');
  assert.strictEqual(context.finalized(12), 12);
  assert.strictEqual(context.getEvents(), 'f');
  assert.strictEqual(context.finalizerLoop(), 7);
  assert.strictEqual(context.getEvents(), '0ff2ff');
  for (const value of [undefined, null, 0, 'raw', error, new Error('external')]) {
    assert.strictEqual(context.catchRaw(value), value);
    assert.throws(() => context.rethrow(value), thrown => thrown === value);
    assert.strictEqual(context.getEvents(), 'r');
  }
  assert.throws(() => context.finallyThrows(), thrown => thrown === 'finally');
  assert.strictEqual(context.getEvents(), 'tf');
  assert.strictEqual(context.nestedFinally(), 5);
  assert.strictEqual(context.getEvents(), 'io');
  const callback = context.catchCallback();
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(callback(), 'captured');
  assert.strictEqual(context.callAndCatch(() => { throw new Error('callback'); }), true);
  assert.strictEqual(context.callAndCatch(() => {}), false);
  assert.strictEqual(await context.promised(41), 42);
  context.createSaved();
  const holder = context.nativeHolder();
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(context.readSaved(), 'saved');
  assert.strictEqual(holder.child.message, 'child');
  assert.strictEqual(holder.child.code, 33);
}

async function main() {
  try {
    for (const target of ['js', 'wasm']) {
      for (const [mode, flags] of [
        ['debug', []], ['minify', ['--js-minify']],
        ['mangle', ['--js-mangle']], ['release', ['--release']],
      ]) {
        const output = path.join(dir, target + '-' + mode + '.js');
        try {
          execFileSync(process.execPath, [compiler, input, '--target=' + target,
            '--output-file=' + output, '--message-limit=0', ...flags], {stdio: 'pipe'});
        } catch (error) {
          throw new Error(error.stdout.toString() + error.stderr.toString());
        }
        await exercise(fs.readFileSync(output, 'utf8'));
        if (target === 'wasm') {
          const unsupported = vm.createContext({WebAssembly: {
            Module: WebAssembly.Module, Instance: WebAssembly.Instance,
          }});
          assert.throws(() => vm.runInContext(fs.readFileSync(output, 'utf8'), unsupported), /requires WebAssembly exception handling/);
        }
        if (target === 'wasm' && (mode === 'debug' || mode === 'release')) {
          execFileSync(process.execPath, ['--expose-gc', path.join(__dirname, 'native-gc.js'), output], {stdio: 'inherit'});
        }
        console.log(target + ' ' + mode + ' feature coverage passed');
      }
    }
    if (process.argv[3]) {
      const compilerAPI = require(path.resolve(process.argv[3])).create();
      const contents = fs.readFileSync(input, 'utf8');
      for (const target of ['js', 'wasm']) {
        for (const release of [false, true]) {
          const result = compilerAPI.compile({
            target, release, inputs: [{name: 'features.sk', contents}],
          });
          const errors = result.log.diagnostics.filter(diagnostic => diagnostic.kind === 'error');
          assert.deepStrictEqual(errors, [], result.log.text);
          assert.strictEqual(result.outputs.length, 1);
          await exercise(result.outputs[0].contents);
          // Keep the externally reported reproducer exact, independently of
          // the larger feature fixture and its export wrappers.
          const minimal = compilerAPI.compile({target, release, inputs: [{
            name: 'make.sk', contents: '@export\ndef make dynamic { return dynamic.Object.new() }',
          }]});
          assert.deepStrictEqual(minimal.log.diagnostics, []);
          const context = vm.createContext({});
          vm.runInContext(minimal.outputs[0].contents, context);
          const first = context.make(), second = context.make();
          assert.strictEqual(typeof first, 'object');
          assert.notStrictEqual(first, second);
          assert.notStrictEqual(first, vm.runInContext('Object', context));
          console.log(target + ' API ' + (release ? 'release' : 'debug') + ' feature coverage passed');
        }
      }
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
