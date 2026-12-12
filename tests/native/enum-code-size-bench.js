// Controlled size comparison of release output with shared variant helpers.
// node tests/native/enum-code-size-bench.js [compiler] [output-directory]
// Factory retention is held constant with @neverinline. Constructor callers use
// direct new expressions (no redundant wrapper factories). No compiler edits.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const {execFileSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const output = path.resolve(process.argv[3] || 'out/enum-code-size');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-enum-size-'));
const header = `enum SizeOption<T> {
 @neverinline
 None
 @neverinline
 Some(T)
}
enum SizeResult<T, E> {
 @neverinline
 Ok(T)
 @neverinline
 Err(E)
}
`;
const tiny = `@export
def make(flag bool, value int) SizeOption<int> {
 return flag ? .Some(value) : .None
}
`;
const typical = `@export
def options(n int) List<SizeOption<int>> {
 var values List<SizeOption<int>> = []
 for i in 0..n { values.append(i % 4 == 0 ? SizeOption<int>.None : SizeOption<int>.Some(i)) }
 return values
}
@export
def results(n int) List<SizeResult<int, int>> {
 var values List<SizeResult<int, int>> = []
 for i in 0..n { values.append(i % 8 == 0 ? SizeResult<int, int>.Err(i) : SizeResult<int, int>.Ok(i)) }
 return values
}
@export
def run(n int) int {
 var sum = 0
 for value in options(n) {
  match value {
   case .Some(x) { sum += x }
   case .None { sum -= 1 }
  }
 }
 for value in results(n) {
  match value {
   case .Ok(x) { sum += x }
   case .Err(error) { sum -= error }
  }
 }
 return sum
}
`;
function callSites(count) {
  let source = '';
  for (let i = 0; i < count; i++) {
    source += i % 2 === 0
      ? `@export\ndef f${i}(value int) SizeOption<int> { return value % 2 == 0 ? .Some(value + ${i}) : .None }\n`
      : `@export\ndef f${i}(value int) SizeResult<int, int> { return value % 2 == 0 ? .Ok(value + ${i}) : .Err(value - ${i}) }\n`;
  }
  return source;
}
function factories(code) {
  const pattern = /function ([\w$]+)\(([^)]*)\)\{var ([\w$]+)=\(\{\}\);return ([^{}]*?)\}/g;
  const found = [];
  for (const match of code.matchAll(pattern)) {
    const [, name, params, local, expression] = match;
    const parts = expression.replace(/;$/, '').split(',');
    assert.strictEqual(parts.pop(), local, match[0]);
    const fields = parts.map(part => {
      const assignment = part.match(/^([\w$]+)\.([\w$]+)=(.+)$/);
      assert(assignment && assignment[1] === local, part);
      assert(/^-?\d+$/.test(assignment[3]) || assignment[3] === params, part);
      return {key: assignment[2], value: assignment[3]};
    });
    assert(fields.length === 1 || fields.length === 2, match[0]);
    found.push({original: match[0], name, params, fields});
  }
  const literals = /function ([\w$]+)\(([^)]*)\)\{return\{([^{}]*)\}\}/g;
  for (const match of code.matchAll(literals)) {
    const [, name, params, properties] = match;
    const fields = properties.split(',').map(property => {
      const pair = property.match(/^([\w$]+):(.+)$/);
      assert(pair && (/^-?\d+$/.test(pair[2]) || pair[2] === params), property);
      return {key: pair[1], value: pair[2]};
    });
    assert(fields.length === 1 || fields.length === 2, match[0]);
    found.push({original: match[0], name, params, fields});
  }
  return found;
}
function rewrite(code, found, kind) {
  for (let i = 0; i < found.length; i++) {
    const f = found[i];
    const local = ['a', 'b', 'c'].find(name => name !== f.params);
    const body = kind === 'assign'
      ? 'var ' + local + '=({});return ' + f.fields.map(x => local + '.' + x.key + '=' + x.value).join(',') + ',' + local
      : kind === 'literal'
      ? 'return{' + f.fields.map(x => x.key + ':' + x.value).join(',') + '}'
      : f.fields.map(x => 'this.' + x.key + '=' + x.value).join(';');
    let replacement = `function ${f.name}(${f.params}){${body}}`;
    if (kind === 'constructor-factory') {
      const ctor = String.fromCharCode(65 + i);
      assert(!new RegExp('\\b' + ctor + '\\b').test(code), 'Constructor name collision');
      replacement = `function ${ctor}(${f.params}){${body}}function ${f.name}(${f.params}){return new ${ctor}${f.params ? '(' + f.params + ')' : ''}}`;
    }
    code = code.replace(f.original, replacement);
  }
  if (kind === 'constructor') {
    for (const f of found) {
      const escaped = f.name.replace(/[$]/g, '\\$');
      const calls = new RegExp('\\b' + escaped + '\\(', 'g');
      code = code.replace(calls, (match, offset) => code.slice(offset - 9, offset) === 'function ' ? match : 'new ' + match);
      if (!f.params) code = code.replace(new RegExp('\\bnew ' + escaped + '\\(\\)', 'g'), 'new ' + f.name);
    }
  }
  return code;
}
function sizes(code) {
  return {raw: Buffer.byteLength(code), gzip: zlib.gzipSync(code, {level: 9}).length,
    brotli: zlib.brotliCompressSync(code, {params: {[zlib.constants.BROTLI_PARAM_QUALITY]: 11}}).length};
}
function scope(code) {
  const result = {};
  vm.runInNewContext(code, result);
  return result;
}
const plain = value => JSON.parse(JSON.stringify(value));
function validate(profile, actual, expected) {
  if (profile === 'tiny') {
    for (const flag of [false, true]) assert.deepStrictEqual(plain(actual.make(flag, 17)), plain(expected.make(flag, 17)));
  } else if (profile === 'typical') {
    for (const n of [0, 1, 17, 1000]) {
      assert.strictEqual(actual.run(n), expected.run(n));
      assert.deepStrictEqual(plain(actual.options(n)), plain(expected.options(n)));
      assert.deepStrictEqual(plain(actual.results(n)), plain(expected.results(n)));
    }
  } else {
    for (const name of Object.keys(expected)) {
      for (const n of [0, 1, 17, 1000]) assert.deepStrictEqual(plain(actual[name](n)), plain(expected[name](n)));
    }
  }
}
try {
  fs.mkdirSync(output, {recursive: true});
  const measurements = [];
  for (const [profile, source] of Object.entries({tiny, typical, '32-functions': callSites(32), '128-functions': callSites(128)})) {
    const input = path.join(temp, 'input.sk');
    const target = path.join(temp, 'output.js');
    fs.writeFileSync(input, header + source);
    execFileSync(process.execPath, [compiler, input, '--release', '--output-file=' + target], {stdio: 'pipe'});
    const current = fs.readFileSync(target, 'utf8');
    const found = factories(current);
    assert.strictEqual(found.length, profile === 'tiny' ? 2 : 4, current);
    const expected = scope(current);
    for (const kind of ['assign', 'literal', 'constructor', 'constructor-factory']) {
      const code = rewrite(current, found, kind);
      validate(profile, scope(code), expected);
      const helpers = rewrite(found.map(f => f.original).join(''), found, kind);
      fs.writeFileSync(path.join(output, profile + '.' + kind + '.js'), code);
      measurements.push({profile, kind, factories: found.length, ...sizes(code), helperBytes: sizes(helpers)});
    }
  }
  const report = {timestamp: new Date().toISOString(), node: process.version,
    compression: {gzipLevel: 9, brotliQuality: 11, zlib: process.versions.zlib, brotli: process.versions.brotli},
    methodology: 'Minified Skew release output; private numeric tags; shared factory retention fixed with @neverinline. Alternate emissions preserve names, fields, and program logic. Constructor mode uses direct new calls; constructor-factory adds shared wrappers, matching the timing benchmark. Sizes cover each complete JS program, compressed independently. All outputs verified against baseline.',
    measurements};
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  console.table(measurements.map(({profile, kind, raw, gzip, brotli}) => ({profile, kind, raw, gzip, brotli})));
} finally {
  fs.rmSync(temp, {recursive: true, force: true});
}
