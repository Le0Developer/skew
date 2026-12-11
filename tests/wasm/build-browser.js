// Build real-browser pages: node tests/wasm/build-browser.js [compiler]
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');
const root = path.resolve(__dirname, '../..');
const compiler = path.resolve(process.argv[2] || path.join(root, 'out/skewc.js'));
const output = path.join(root, 'out/wasm-browser');
fs.mkdirSync(output, {recursive: true});
for (const target of ['js', 'wasm']) {
  for (const mode of ['debug', 'release']) {
    const name = target + '-' + mode;
    const js = path.join(output, name + '.js');
    execFileSync(process.execPath, [compiler, path.join(__dirname, 'browser.sk'),
      '--target=' + target, '--output-file=' + js,
      ...(mode === 'release' ? ['--release'] : [])], {stdio: 'inherit'});
    fs.writeFileSync(path.join(output, name + '.html'),
      '<!doctype html><meta charset="utf-8"><title>Skew WASM native inheritance</title><body>Running…<script>\n' +
      fs.readFileSync(js, 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, 'browser.js'), 'utf8') + '\n</script>');
  }
}
