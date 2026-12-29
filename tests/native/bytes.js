const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {execFileSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-bytes-'));
const input = path.join(dir, 'bytes.sk');

try {
  fs.writeFileSync(input, `
    @export
    def allocate(n int) bytes { return bytes.new(n) }

    @export
    def update(data bytes) bytes {
      var values bytes = [-1, 257, 3]
      var sum = 0
      for value in values { sum += value }
      data[0] = sum
      data[1] = -2
      data[2] = data.count
      data[3] = values[0] == 255 && values[1] == 1 ? 1 : 0
      var copy = data.clone
      copy[0] = 0
      return bytes.fromList(copy.slice(1, 3).toList)
    }
  `);
  for (const flags of [[], ['--release']]) {
    for (const extension of ['js', 'wasm.js', 'ts', 'cpp', 'cs']) {
      const file = path.join(dir, (flags.length ? 'release.' : 'debug.') + extension);
      execFileSync(process.execPath, [compiler, input, '--output-file=' + file, ...flags]);
      const code = fs.readFileSync(file, 'utf8');
      if (extension === 'cs') {
        assert.match(code, /new byte\[/);
      } else if (extension === 'cpp') {
        assert.match(code, /new Skew::Bytes\(/);
      } else if (extension === 'ts') {
        assert.match(code, /new Uint8Array\(/);
        assert.doesNotMatch(code, /^import .*from ".*native.*"/m);
      } else {
        const {allocate, update} = require(file);
        assert.deepStrictEqual(allocate(4), new Uint8Array(4));
        const data = new Uint8Array(4);
        const result = update(data);
        assert.deepStrictEqual(data, Uint8Array.of(3, 254, 4, 1));
        assert.deepStrictEqual(result, Uint8Array.of(254, 4));
      }
    }
  }
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
