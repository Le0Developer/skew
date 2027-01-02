const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
// Imported classes can describe host singleton objects. Their Skew type
// names need not exist as JavaScript constructors at all.
for (const options of [{}, {release:true}, {obfuscate:true}]) {
  const contents = `
    @import
    class Console { def log(n int) int }
    @import
    var console Console
    @import
    var other Console
    @export
    def run(n int) int { return console.log(n) + other.log(n) }
  `;
  const r=api.compile({target:'js',inputs:[{name:'singleton.sk',contents}],jsBindImports:true,...options});
  assert.strictEqual(r.log.text,'');
  assert(!r.outputs[0].contents.includes('console.prototype'));
  assert(!r.outputs[0].contents.includes('Object.getOwnPropertyDescriptor'), 'Known objects still use the capture factory');
  let getterCalls=0;
  const originalLog=function(n){assert.strictEqual(this,console);return this.base+n;};
  const console={base:7,get log(){getterCalls++;return originalLog;}};
  const other={base:20,log(n){assert.strictEqual(this,other);return this.base+n;}};
  const ctx={console,other}; // No global Console constructor.
  vm.runInNewContext(r.outputs[0].contents,ctx);
  assert.strictEqual(getterCalls,1);
  assert.strictEqual(ctx.run(3),33);
  assert.strictEqual(getterCalls,1);
  Object.defineProperty(console,'log',{value(){throw Error('replacement getter used');}});
  other.log=()=>{throw Error('replacement used');};
  ctx.console={log(){throw Error('replacement receiver used');}};
  assert.strictEqual(ctx.run(4),35);
  assert.strictEqual(getterCalls,1);
}
// Namespace imports and imported class aliases may both denote an object
// such as console. Neither requires that object to have a prototype field.
for (const options of [{}, {release:true}, {obfuscate:true}]) {
  for (const asClass of [false,true]) {
    const contents=asClass ? `
      @import
      @rename("console")
      class Console { def log(n int) int }
      @export
      def run(value Console,n int) int { return value.log(n) }
    ` : `
      @import
      namespace console { def log(n int) int }
      @export
      def run(n int) int { return console.log(n) }
    `;
    const r=api.compile({target:'js',inputs:[{name:'console-object.sk',contents}],jsBindImports:true,...options});
    assert.strictEqual(r.log.text,'');
    const console={base:10,log(n){return this.base+n;}};
    const ctx={console};vm.runInNewContext(r.outputs[0].contents,ctx);
    assert.strictEqual(asClass?ctx.run(console,3):ctx.run(3),13);
    console.log=()=>{throw Error('replacement used');};
    assert.strictEqual(asClass?ctx.run(console,4):ctx.run(4),14);
  }
}
// A structural imported type may exist only in Skew. Its actual receiver
// supplies the method; getters still run before argument evaluation.
for(const qualified of [false,true]) for(const options of [{},{release:true},{obfuscate:true}]) {
  const contents=(qualified ? '@import\nnamespace Types { namespace missing { class Console { def log(n int) int } } }' : '@import\nclass Console { def log(n int) int }')+`
    @import
    def argument int
    @export
    def run(value ${qualified?'Types.missing.Console':'Console'}) int { return value.log(argument) }
  `;
  const r=api.compile({target:'js',inputs:[{name:'structural.sk',contents}],jsBindImports:true,...options});
  assert.strictEqual(r.log.text,'');
  const events=[];
  const ctx={Types:{},argument(){events.push('argument');return 3;}};
  vm.runInNewContext(r.outputs[0].contents,ctx);
  for(const absent of [null,undefined]) assert.throws(()=>ctx.run(absent),e=>e.name==='TypeError');
  assert.deepStrictEqual(events,[]);
  const receiver={base:7,get log(){events.push('get');return function(n){assert.strictEqual(this,receiver);events.push('call');return this.base+n;};}};
  assert.strictEqual(ctx.run(receiver),10);
  assert.deepStrictEqual(events,['get','argument','call']);
  assert.strictEqual(ctx.run({log(n){return n*2;}}),6);
}
// Known imported object paths are evaluated once, preserving that receiver
// even if a later read of the host property would return a different object.
for(const options of [{},{release:true},{obfuscate:true}]) {
  const contents=`
    @import
    class Console { def log(n int) int }
    @import
    @rename("host.hiddenConsole")
    var output Console
    @export
    def run(n int) int { return output.log(n) }
  `;
  const r=api.compile({target:'js',inputs:[{name:'object-path.sk',contents}],jsBindImports:true,...options});
  assert.strictEqual(r.log.text,'');
  let reads=0;
  const receiver={base:9,log(n){assert.strictEqual(this,receiver);return this.base+n;}};
  const ctx={host:{get hiddenConsole(){reads++;return receiver;}}};
  vm.runInNewContext(r.outputs[0].contents,ctx);
  assert.strictEqual(reads,1);
  assert.strictEqual(ctx.run(3),12);assert.strictEqual(ctx.run(4),13);
  assert.strictEqual(reads,1);
}
// Even a real constructor may install methods on instances rather than its
// prototype. An absent prototype member cannot be captured as a function.
for(const options of [{},{release:true},{obfuscate:true}]) {
  const contents='@import\nclass Item { def read(n int) int }\n@export\ndef run(value Item,n int) int { return value.read(n) }';
  const r=api.compile({target:'js',inputs:[{name:'instance-members.sk',contents}],jsBindImports:true,...options});
  assert.strictEqual(r.log.text,'');
  class Item { constructor(base){this.base=base;this.read=function(n){return this.base+n;};} }
  const ctx={Item};vm.runInNewContext(r.outputs[0].contents,ctx);
  assert.strictEqual(ctx.run(new Item(7),3),10);
  assert.strictEqual(ctx.run(new Item(20),4),24);
}
const source = `
  @import
  namespace host {
    namespace nested { def read(n int) int }
  }
  @import
  class Item { def read(n int) int }
  @export
  def read(item Item, n int) int { return host.nested.read(n) + item.read(n) }
`;
for(const options of [{jsMangle:false},{jsMangle:true},{obfuscate:true}]) {
  const contents=`
    @import
    @rename("a.hidden.Item")
    class Item { def read(n int) int }
    @export
    def run(value Item,n int) int { return value.read(n) }
  `;
  const r=api.compile({target:'js',inputs:[{name:'class-path.sk',contents}],jsBindImports:true,...options});
  assert.strictEqual(r.log.text,'');
  let captures=0;
  class Item { read(n){return this.base+n;} }
  const ctx={a:{get hidden(){captures++;return {Item};}}};
  vm.runInNewContext(r.outputs[0].contents,ctx);
  assert.strictEqual(captures,1);
  Item.prototype.read=()=>{throw Error('prototype replacement used');};
  assert.strictEqual(ctx.run(Object.assign(new Item(),{base:8}),3),11);
  assert.strictEqual(captures,1);
}
for (const generic of [false, true]) for (const options of [{}, {release: true}, {obfuscate: true}]) {
  const contents = generic ? source.replaceAll('def read(n int) int', 'def read<T>(n T) T').replaceAll('.read(n)', '.read<int>(n)') : source;
  const r = api.compile({inputs: [{name: 'imports.sk', contents}], target: 'js', jsBindImports: true, ...options});
  assert.strictEqual(r.log.text, '');
  if (options.obfuscate) assert(!r.outputs[0].contents.includes('nested'));
  let namespaceReads = 0, methodReads = 0;
  class Item {}
  Object.defineProperty(Item.prototype, 'read', {configurable: true, get() {
    methodReads++;
    const base = this.value;
    const f = function(n) { return base * n; };
    f.call = f.bind = () => { throw new Error('own invocation hook used'); };
    return f;
  }});
  const host = {get nested() {
    namespaceReads++;
    const read = function(n) { return this.base + n; };
    read.bind = () => { throw new Error('own bind hook used'); };
    return {base: namespaceReads * 10, read};
  }};
  const ctx = {Item, host};
  vm.runInNewContext(r.outputs[0].contents, ctx);
  assert.strictEqual(namespaceReads, 1, 'receiver must be the same object used to fetch the function');
  assert.strictEqual(methodReads, 0, 'capture the getter without invoking it on the prototype');
  const item = Object.assign(new Item(), {value: 4});
  assert.strictEqual(ctx.read(item, 3), 25);
  assert.strictEqual(ctx.read(item, 4), 30);
  assert.strictEqual(namespaceReads, 1);
  assert.strictEqual(methodReads, 2);
  Object.defineProperty(Item.prototype, 'read', {value() { throw new Error('replacement getter used'); }});
  assert.strictEqual(ctx.read(item, 5), 35);
  assert.strictEqual(methodReads, 3);
}

// Resolve a captured accessor before evaluating arguments. If its result is
// not callable, JavaScript still evaluates arguments before the call fails.
const ordered = `
  @import
  class Item { def read(n int) int }
  @import
  def argument int
  @export
  def ordered(item Item) int { return item.read(argument) }
`;
for (const generic of [false, true]) for (const options of [{}, {release: true}, {obfuscate: true}]) {
  for (const behavior of ['method', 'noncallable', 'throw']) {
    const events = [];
    class Base {}
    class Item extends Base {}
    Object.defineProperty(Base.prototype, 'read', {get() {
      events.push('get');
      assert.strictEqual(this.value, 4);
      if (behavior === 'throw') throw new Error('getter failed');
      if (behavior === 'noncallable') return 3;
      return function(n) { events.push('call'); return this.value * n; };
    }});
    const contents = generic ? ordered.replace('def read(n int) int', 'def read<T>(n T) T').replace('item.read(argument)', 'item.read<int>(argument)') : ordered;
    const r = api.compile({inputs: [{name: 'order.sk', contents}], target: 'js', jsBindImports: true, ...options});
    assert.strictEqual(r.log.text, '');
    const ctx = {Item, argument() { events.push('argument'); return 6; }};
    vm.runInNewContext(r.outputs[0].contents, ctx);
    assert.deepStrictEqual(events, []);
    for (const absent of [null, undefined]) {
      assert.throws(() => ctx.ordered(absent), e => e.name === 'TypeError');
      assert.deepStrictEqual(events, []);
    }
    const item = Object.assign(new Item(), {value: 4});
    if (behavior === 'method') {
      assert.strictEqual(ctx.ordered(item), 24);
      assert.deepStrictEqual(events, ['get', 'argument', 'call']);
    } else if (behavior === 'throw') {
      assert.throws(() => ctx.ordered(item), /getter failed/);
      assert.deepStrictEqual(events, ['get']);
    } else {
      assert.throws(() => ctx.ordered(item), e => e.name === 'TypeError');
      assert.deepStrictEqual(events, ['get', 'argument']);
    }
  }
}


// A bare eval call has lexical semantics. Binding it turns it into indirect
// eval, which cannot read the caller's local variables.
for (const options of [{}, {jsStatefulValues: true, jsObfuscateStrings: true}, {jsObfuscateCalls: true}]) {
  const r = api.compile({inputs: [{name: 'eval.sk', contents: `
    @import
    def eval(code string) dynamic
    @neverinline
    def lexical(n int) dynamic { return eval("n") }
    @neverinline
    def other(n int) int { return n + 1 }
    @export
    def run(n int) dynamic { return lexical(other(n)) }
  `}], target: 'js', jsBindImports: true, jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  const ctx = {};
  vm.runInNewContext(r.outputs[0].contents, ctx);
  assert.strictEqual(ctx.run(4), 5);
  const strict = {};
  vm.runInNewContext('\"use strict\";'+r.outputs[0].contents, strict);
  assert.strictEqual(strict.run(4), 5);
}


// ES5 reflection APIs require an object, while primitive method access boxes
// its receiver. Import capture must apply the same boxing before inspection.
{
  const r = api.compile({inputs: [{name: 'boxing.sk', contents: '@export\ndef integer(n int) string { return n.toString }\n@export\ndef text(n string) string { return n.toString }'}], target: 'js', jsBindImports: true});
  assert.strictEqual(r.log.text, '');
  class Item { read(n) { return n; } }
  const ctx = vm.createContext({Item, host: {nested: {read: n => n}}});
  vm.runInContext(`
    const originalDescriptor = Object.getOwnPropertyDescriptor;
    Object.getOwnPropertyDescriptor = function(o,k) {
      if ((typeof o !== 'object' || o === null) && typeof o !== 'function') throw Error('unboxed receiver');
      return originalDescriptor(o,k);
    };
  `, ctx);
  vm.runInContext(r.outputs[0].contents, ctx);
  assert.strictEqual(ctx.integer(7), '7');
  assert.strictEqual(ctx.text('text'), 'text');
}

// Renamed imports can spell a dotted host path without a Skew namespace.
// Preserve the receiver and reserve the path's root against generated names.
for (const root of ['a', 'b', 'host']) for (const options of [
  {jsMangle: true},
  {jsBindImports: true, jsMangle: false},
  {jsBindImports: true, jsObfuscateStrings: true, jsMangle: false},
  {obfuscate: true},
]) {
  const contents = `
    @import
    @rename("${root}.hiddenReceiver.hiddenRead")
    def external(n int) int
    @export
    def run(n int) int { return external(n) }
  `;
  const r = api.compile({inputs: [{name: 'renamed-path.sk', contents}], target: 'js', ...options});
  assert.strictEqual(r.log.text, '');
  if (options.jsObfuscateStrings || options.obfuscate) {
    assert(!r.outputs[0].contents.includes('hiddenReceiver'));
    assert(!r.outputs[0].contents.includes('hiddenRead'));
  }
  let reads = 0;
  const receiver = {base: 10, hiddenRead(n) { return this.base + n; }};
  const ctx = {[root]: {get hiddenReceiver() { reads++; return receiver; }}};
  vm.runInNewContext(r.outputs[0].contents, ctx);
  assert.strictEqual(ctx.run(3), 13);
  if (options.jsBindImports || options.obfuscate) {
    receiver.hiddenRead = () => { throw Error('replacement used'); };
    assert.strictEqual(ctx.run(4), 14);
    assert.strictEqual(reads, 1);
  }
}
console.log('Import binding capture regressions passed');
