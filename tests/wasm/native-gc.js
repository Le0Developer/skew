// Run in a child Node process with --expose-gc to check native-object retention.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
async function main() {
  const context = vm.createContext({EventTarget, Event, Promise});
  context.module = {exports: context};
  context.exports = context;
  vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), context);
  context.createSaved();
  const holder = context.nativeHolder();
  const callback = context.catchCallback();
  const widget = new context.Widget();
  widget.watch();
  // Prune transient foreign handles so they cannot accidentally pin the objects.
  context.errorCode('other');
  for (let i = 0; i < 3; i++) {
    await new Promise(resolve => setImmediate(resolve));
    global.gc();
  }
  assert.strictEqual(context.readSaved(), 'saved');
  assert.strictEqual(holder.child.message, 'child');
  assert.strictEqual(callback(), 'captured');
  widget.send(new Event('ping'));
  assert.strictEqual(widget.count, 1);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
