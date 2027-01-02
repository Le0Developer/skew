const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const {spawnSync} = require('child_process');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const cli = path.resolve(process.argv[3] || 'skewc.js');
const source = `
  class Counter {
    var value int
    @neverinline
    def advance(n int) int { value += n
      return value }
  }
  var counter = Counter.new(7)
  @export
  def run(n int) int { return counter.advance(n) }
`;
function verify(code, preserve) {
  assert.strictEqual(/Counter\.prototype/.test(code), preserve, code);
  const ctx = {};
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.run(1), 8);
  assert.strictEqual(ctx.run(2), 10);
}
for (const options of [
  {release: true, globalizeAllFunctions: false},
  {release: true, noGlobalizeFunctions: true},
  {release: true, globalizeAllFunctions: true, noGlobalizeFunctions: true},
  {release: true, obfuscate: true, noGlobalizeFunctions: true},
]) {
  const r = api.compile({inputs: [{name: 'methods.sk', contents: source}], target: 'js', jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  verify(r.outputs[0].contents, true);
}
for (const options of [{release: true}, {release: true, noGlobalizeFunctions: false}]) {
  const r = api.compile({inputs: [{name: 'methods.sk', contents: source}], target: 'js', jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  verify(r.outputs[0].contents, false);
}
{
  const r = api.compile({inputs: [{name: 'forced.sk', contents: source.replace('@neverinline', '@alwaysinline')}], target: 'js', release: true, noGlobalizeFunctions: true, jsMangle: false});
  assert.strictEqual(r.log.text, '');
  verify(r.outputs[0].contents, true);
}
{
  const r = api.compile({inputs: [{name: 'mixin.sk', contents: `
    class Mixin { def value int { return 7 } }
    class Item ::: Mixin {}
    @export
    def run int { return Item.new.value }
  `}], target: 'js', release: true, noGlobalizeFunctions: true});
  assert.match(r.log.text, /Mixins are incompatible with --no-globalize-functions/);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-methods-'));
try {
  const input = path.join(dir, 'methods.sk'), output = path.join(dir, 'methods.js');
  fs.writeFileSync(input, source);
  for (const flags of [
    ['--release', '--no-globalize-functions'],
    ['--no-globalize-functions', '--release', '--globalize-functions'],
    ['--release', '--globalize-functions=false'],
  ]) {
    const r = spawnSync(process.execPath, [cli, input, '--js-mangle=false', '--output-file=' + output, ...flags], {encoding: 'utf8'});
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    verify(fs.readFileSync(output, 'utf8'), true);
  }
} finally { fs.rmSync(dir, {recursive: true, force: true}); }
console.log('Method globalization veto regressions passed');
