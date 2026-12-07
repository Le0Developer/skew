// Build real-browser regression pages: node tests/native/build-browser.js [compiler]
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');
const root = path.resolve(__dirname, '../..');
const compiler = path.resolve(process.argv[2] || path.join(root, 'skewc.js'));
const output = path.join(root, 'out/native');
fs.mkdirSync(output, {recursive: true});
for (const mode of ['debug', 'release']) {
  const js = path.join(output, mode + '.js');
  execFileSync(process.execPath, [compiler, path.join(__dirname, 'element.sk'), '--output-file=' + js,
    ...(mode === 'release' ? ['--release'] : [])], {stdio: 'inherit'});
  const code = fs.readFileSync(js, 'utf8');
  if (mode === 'release' && /\.state\b|\.bump\b/.test(code)) throw new Error('Internal members were not optimized');
  fs.writeFileSync(path.join(output, mode + '.html'), '<!doctype html><meta charset="utf-8"><title>Skew native inheritance</title><body>Running…<script>\n' + code + '\n' + fs.readFileSync(path.join(__dirname, 'browser.js'), 'utf8') + '\n</script>');
}
