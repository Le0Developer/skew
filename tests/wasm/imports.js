const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function compile(source, flags) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'imports.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let binary, imports;
  let calls = 0;
  const scope = vm.createContext({host: {echo(value) { calls++; return value; }}, WebAssembly: {
    Module: function(bytes) { binary = Buffer.from(bytes); return new WebAssembly.Module(bytes); },
    Instance: function(module, values) { imports = values.host; return new WebAssembly.Instance(module, values); },
    Tag: WebAssembly.Tag, Exception: WebAssembly.Exception,
  }});
  vm.runInContext(result.outputs[0].contents, scope);
  return {scope, binary, imports, calls: () => calls};
}
function signatures(binary) {
  let offset = 8;
  function leb() { let value = 0, shift = 0, byte; do { byte = binary[offset++]; value |= (byte & 127) << shift; shift += 7; } while (byte & 128); return value; }
  function name() { const size = leb(); const text = binary.toString('utf8', offset, offset + size); offset += size; return text; }
  const types = [], imports = new Map();
  while (offset < binary.length) {
    const id = binary[offset++], size = leb(), end = offset + size;
    if (id === 1) {
      for (let count = leb(); count > 0; count--) {
        assert.strictEqual(binary[offset++], 0x60);
        const parameters = Array.from({length: leb()}, () => binary[offset++]);
        const results = Array.from({length: leb()}, () => binary[offset++]);
        types.push(JSON.stringify([parameters, results]));
      }
    } else if (id === 2) {
      for (let count = leb(); count > 0; count--) {
        name(); const field = name(); assert.strictEqual(binary[offset++], 0);
        imports.set(field, types[leb()]);
      }
    }
    offset = end;
  }
  return imports;
}
const source = `
@export
class Box {
  var x = 1
  var y = 2
  def sum int { return x + y }
  def again int { return x + y }
}
@export
def first(value dynamic) dynamic { return dynamic.host.echo(value) }
@export
def second(value dynamic) dynamic { return dynamic.host.echo(value) }
@export
def boxInt(value int) dynamic { return value }
@export
def boxDouble(value double) dynamic { return value }
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}]) {
  const constant = compile('@export\ndef constant int { return 12 }', flags);
  assert.strictEqual(constant.scope.constant(), 12);
  assert.strictEqual(WebAssembly.Module.imports(new WebAssembly.Module(constant.binary)).length, 0, 'numeric constants must not import JS functions');
  const program = compile(source, flags), keys = new Set(), functions = new Map();
  const types = signatures(program.binary);
  for (const [name, signature] of types) {
    const fn = program.imports[name], body = fn.toString(), key = signature + ':' + body;
    assert(!keys.has(key), 'duplicate typed import: ' + body);
    keys.add(key);
    if (!functions.has(fn)) functions.set(fn, new Set());
    functions.get(fn).add(signature);
    assert(!/^function\([^)]*\)\s*\{\s*return [\w$.]+\(\w+\);?\s*\}$/.test(body), 'forwarding imports should reference their helper directly');
  }
  assert([...functions.values()].some(types => types.size > 1), 'one JS helper can serve distinct typed WASM imports');
  const object = new program.scope.Box();
  assert.strictEqual(object.sum(), 3);
  assert.strictEqual(object.again(), 3);
  const marker = {};
  assert.strictEqual(program.scope.first(marker), marker);
  assert.strictEqual(program.scope.second(marker), marker);
  assert.strictEqual(program.calls(), 2, 'sharing a function must not cache its result');
  assert.strictEqual(program.scope.boxInt(12), 12);
  assert.strictEqual(program.scope.boxDouble(12.5), 12.5);
  console.log(JSON.stringify(flags) + ' import deduplication tests passed');
}
