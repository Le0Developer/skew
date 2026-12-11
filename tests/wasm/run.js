// Run after building the compiler: node tests/wasm/run.js out/skewc.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const {execFileSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-wasm-'));
let sequence = 0;
function compile(source, flags = [], target = true) {
  const input = path.join(dir, 'input-' + sequence + '.sk');
  const output = path.join(dir, 'output-' + sequence++ + '.wasm.js');
  fs.writeFileSync(input, source);
  execFileSync(process.execPath, [compiler, input, '--output-file=' + output,
    ...(target ? ['--target=' + (target === true ? 'wasm' : target)] : []), '--message-limit=0', ...flags], {stdio: 'pipe'});
  return {code: fs.readFileSync(output, 'utf8'), output};
}
function reject(source, expected, flags = []) {
  assert.throws(() => compile(source, flags), error => {
    const text = error.stdout.toString() + error.stderr.toString();
    assert(text.includes(expected), text);
    return true;
  });
}
try {
  const source = fs.readFileSync(path.join(__dirname, 'basic.sk'), 'utf8');
  let debugSize;
  let debugLines;
  let debugBinary;
  for (const flags of [[], ['--js-minify'], ['--js-mangle'], ['--release']]) {
    const {code, output} = compile(source, flags);
    let instance;
    let modules = 0;
    let binary;
    const marker = {};
    const context = {
      host: {
        report(x) { return x + 100; },
        describe(p) { return 'point ' + p.sum(); },
        callback(p) { assert.strictEqual(p, point); return p; },
        reenter() { context.makeCycle(1000); },
      },
      Foreign: class {
        constructor(x) { this.value = x; }
        increase(x) { this.value += x; return this.value; }
      },
      WebAssembly: {
        Module: function(bytes) {
          modules++;
          binary = Buffer.from(bytes).toString('base64');
          assert(WebAssembly.validate(bytes));
          assert.deepStrictEqual(Array.from(bytes.slice(0, 8)), [0,97,115,109,1,0,0,0]);
          return new WebAssembly.Module(bytes);
        },
        Instance: function(module, imports) {
          return instance = new WebAssembly.Instance(module, imports);
        },
      },
    };
    vm.runInNewContext(code, context);
    assert.strictEqual(modules, 1);
    if (flags.length === 0) {
      debugSize = code.length;
      debugLines = code.split('\n').length;
      debugBinary = binary;
      assert(code.includes('function collect('));
      assert(code.includes('\n  function '));
    } else {
      if (!flags.includes('--release')) assert.strictEqual(binary, debugBinary);
      assert(code.length < debugSize, 'JS options must shrink the glue');
      if (flags.includes('--js-minify') || flags.includes('--release')) {
        assert(code.split('\n').length < debugLines / 2, 'glue must be minified');
      }
      if (flags.includes('--js-mangle') || flags.includes('--release')) {
        assert(!code.includes('function collect('), 'runtime names must be mangled');
      }
    }
    assert(instance.exports.memory instanceof WebAssembly.Memory);
    assert.strictEqual(context.add(20, 22), 42);
    assert.strictEqual(context.add(2147483647, 1), -2147483648);
    assert.strictEqual(context.twice(7), 14);
    assert.strictEqual(context.notify(5), 106);
    assert.strictEqual(context.dynamicCall(9), 109);
    assert.strictEqual(context.factorial(6), 720);
    assert.strictEqual(context.loop(10), 19);
    assert.strictEqual(context.choose(true, 1.5, 2.5), 1.5);
    assert.strictEqual(context.choose(false, 1.5, 2.5), 2.5);
    assert.strictEqual(context.divide(9, 0), 0);
    assert.strictEqual(context.divide(-2147483648, -1), -2147483648);
    assert.strictEqual(context.negate(-2147483648), -2147483648);
    for (const x of [NaN, Infinity, -Infinity, 4294967297, -3.5]) {
      assert.strictEqual(context.castInt(x), x | 0);
    }
    assert.strictEqual(context.modulo(-7, 3), -1);
    assert.strictEqual(context.literalDouble(), 1.25);
    assert.strictEqual(context.infinity(), Infinity);
    assert(Number.isNaN(context.notANumber()));
    for (const value of [undefined, null, false, 5, 'text', marker]) {
      assert.strictEqual(context.typeOf(value), typeof value);
    }
    assert.strictEqual(context.concat('hello ', 'world'), 'hello world');
    assert.strictEqual(context.stringLength('a😀'), 3);
    assert.strictEqual(context.listTest(8), 12);
    assert.strictEqual(context.foreignTest(4), 12);
    assert.strictEqual(context.privateObject(4), 12);
    assert.strictEqual(context.boxed(41), 42);
    assert.strictEqual(context.fibonacci(10), 55);
    assert.strictEqual(context.assigned(23), 23);
    assert.strictEqual(context.host.assigned, 23);
    assert.strictEqual(context.selected(true, marker), 42);
    assert.strictEqual(context.selected(false, marker), marker);
    assert.strictEqual(context.dynamicUnary(5), -6);

    const point = new context.OffsetPoint(4);
    assert(point instanceof context.Point);
    assert(point instanceof context.OffsetPoint);
    assert.strictEqual(point.constructor, context.OffsetPoint);
    assert.strictEqual(point.x, 4);
    assert.strictEqual(point.y, 2);
    assert.strictEqual(point.offset, 10);
    assert.strictEqual(point.sum(), 16);
    assert.strictEqual(context.sumPoint(point), 16);
    assert.strictEqual(context.asPoint(point), point);
    assert.strictEqual(context.callback(point), point);
    assert.strictEqual(context.describe(point), 'point 16');
    point.set(8);
    assert.strictEqual(point.sum(), 20);
    point.x = 123456789;
    const view = new DataView(instance.exports.memory.buffer);
    let xOffset = -1;
    for (let offset = 8; offset + 24 <= view.byteLength; offset += 8) {
      if (view.getFloat64(offset, true) === 123456789 &&
          view.getFloat64(offset + 8, true) === 2 &&
          view.getFloat64(offset + 16, true) === 10) xOffset = offset;
    }
    assert(xOffset >= 0, 'class fields must be present in linear memory');
    view.setFloat64(xOffset, 9, true);
    assert.strictEqual(point.x, 9);
    assert.strictEqual(context.sumPoint(point), 21);
    // JS wrappers hold no field data: mutations are immediately visible in WASM.
    assert.deepStrictEqual(Object.keys(point), []);
    assert.throws(() => context.sumPoint(null), /Null Skew object/);
    assert.throws(() => context.sumPoint({}), /Expected a Skew WASM object/);

    const link = new context.Link(null, marker);
    link.next = link;
    context.save(link);
    context.saveForeign(marker);
    const retained = new context.Link(link, undefined);
    context.save(retained);
    // Collection must be suppressed while an import reenters an exported function.
    assert.strictEqual(context.preserveOnImport(11), 33);
    assert.strictEqual(context.getSaved(), retained);
    assert.strictEqual(retained.next.next, link);
    assert.strictEqual(link.payload, marker);
    assert.strictEqual(retained.payload, undefined);
    assert.strictEqual(context.getForeign(), marker);

    // Private cycles are unreachable after each call, so the heap should plateau.
    context.makeCycle(5000);
    const capacity = instance.exports.memory.buffer.byteLength;
    for (let i = 0; i < 10; i++) context.makeCycle(5000);
    assert.strictEqual(instance.exports.memory.buffer.byteLength, capacity);
    assert.strictEqual(point.sum(), 21);
    assert.strictEqual(context.getSaved(), retained);
    assert.strictEqual(context.getForeign(), marker);
    assert.strictEqual(context.counter, 7);
    context.counter = 99;
    assert.strictEqual(context.counter, 99);

    // Node consumers receive exports through CommonJS, without global pollution.
    const api = require(output);
    assert.strictEqual(api.add(3, 4), 7);
    assert.strictEqual(global.add, undefined);
  }
  const construction = fs.readFileSync(path.join(__dirname, 'construction.sk'), 'utf8');
  for (const target of ['js', 'wasm']) {
    for (const flags of [[], ['--js-minify'], ['--js-mangle'], ['--release']]) {
      const {code} = compile(construction, flags, target);
      let lookups = 0;
      class Constructor {
        constructor(value) {
          assert.strictEqual(new.target, Constructor);
          this.value = value;
        }
      }
      const context = vm.createContext({
        Constructor,
        Registry: class { constructor() { this[0] = {value: 27}; } },
        Callable: class { constructor() { return value => value + 4; } },
        getConstructor() { lookups++; return Constructor; },
        getHolder() { lookups++; return {Constructor}; },
        getConstructors() { lookups++; return [Constructor]; },
        getIndex() { lookups++; return 0; },
      });
      vm.runInContext(code, context);
      const first = context.make();
      const second = context.make();
      const object = vm.runInContext('Object', context);
      const mode = target + ' ' + flags.join(' ');
      assert.strictEqual(typeof first, 'object', mode);
      assert.notStrictEqual(first, second, mode);
      assert.notStrictEqual(first, object, mode);
      assert.strictEqual(Object.getPrototypeOf(first), object.prototype, mode);
      first.marker = 42;
      assert.strictEqual(second.marker, undefined, mode);
      assert.strictEqual(object.marker, undefined, mode);
      assert.strictEqual(context.readAfterNew(), 27, mode);
      assert.strictEqual(context.invokeAfterNew(17), 21, mode);
      for (const [name, expectedLookups] of [
        ['makeWithArg', 0], ['makeViaFactory', 1], ['makeViaMember', 1], ['makeViaIndex', 2], ['makeViaCast', 1],
      ]) {
        lookups = 0;
        const value = context[name](17);
        assert(value instanceof Constructor, mode + ' ' + name);
        assert.strictEqual(value.value, 17, mode + ' ' + name);
        assert.strictEqual(lookups, expectedLookups, mode + ' ' + name);
      }
    }
  }
  const inferred = compile('@export\ndef value int { return 42 }', [], false);
  assert.strictEqual(require(inferred.output).value(), 42);
  const entry = compile('@entry\ndef main { dynamic.host.report(42) }');
  let reported;
  vm.runInNewContext(entry.code, {host: {report(x) { reported = x; }}});
  assert.strictEqual(reported, 42);
  const empty = compile('');
  vm.runInNewContext(empty.code, {});
  reject('@export\ndef value int { return 1 }', 'source maps are not supported', ['--js-source-map']);
  console.log('WASM runtime regressions passed (debug, minify, mangle, and release)');
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
