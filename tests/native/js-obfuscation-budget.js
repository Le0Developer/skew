const assert = require('assert'), path = require('path'), vm = require('vm');
const {readerName, closureParameters, escapeRegExp} = require('./js-obfuscation-inspect');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function emit(contents, options) {
  const r = api.compile({target:'js', inputs:[{name:'budget.sk',contents}], jsMangle:false, ...options});
  assert.strictEqual(r.log.text,'');
  return r.outputs[0].contents;
}
const mba = emit('@export\ndef add(a int,b int) int { return a+b }', {jsObfuscateExpressions:true});
assert.doesNotMatch(mba, /function\s+[\w$]+\([^)]*\)\{if\(typeof/, 'MBA still centralized in a helper');
assert.match(mba, /return\s*\(/);
const ctx = {}; vm.runInNewContext(mba,ctx);
assert.strictEqual(ctx.add(2147483647,1),-2147483648);

let functions = '', calls = [];
for (let i=0;i<40;i++) {
  functions += `@neverinline\ndef stage${i}(n int,m int) int { var local=n+${i}\n return local+m+n }\n`;
  calls.push(`stage${i}(n,2)`);
}
functions += '@export\ndef run(n int) int { return '+calls.join('+')+' }';
const multiplexed = emit(functions,{jsObfuscateCalls:true});
const ordinary = (multiplexed.match(/function stage\d+\(/g)||[]).length;
assert(ordinary>=28 && ordinary<40, 'Multiplexing did not retain a bounded selected subset: '+ordinary);
for (const group of multiplexed.matchAll(/switch\([^)]*\)\{([\s\S]*?)default:/g)) {
  const entries=(group[1].match(/=[\w$]+\[0\];/g)||[]).length;
  assert(entries>=2 && entries<=4, 'Multiplex group contains a singleton or too many members');
}
const m={};vm.runInNewContext(multiplexed,m);assert.strictEqual(m.run(3),1100);
const stateful = emit(functions,{jsStatefulValues:true});
const factory=readerName(stateful);
const readers=(stateful.match(new RegExp('=\\s*'+escapeRegExp(factory)+'\\(\\[','g'))||[]).length;
assert(readers>0 && readers<=11, 'Reader count exceeds quarter-function budget: '+readers);
const s={};vm.runInNewContext(stateful,s);assert.strictEqual(s.run(3),1100);
// A reader must not span ordinary unbounded work in its caller.
const slow=emit(`@export
  def run(a int,b int) int { var value=a+b
    dynamic.wait()
    return value+a+b }`,{jsStatefulValues:true});
assert.doesNotMatch(slow,/\.length,[\w$]+=\{__proto__:null\}/);
let clock=0;
const slowContext={performance:{now:()=>clock},wait(){clock+=2000;}};
vm.runInNewContext(slow,slowContext);assert.strictEqual(slowContext.run(3,4),14);

let objects='', updates=[];
for(let i=0;i<40;i++){
  objects+=`class Cell${i} { var value int }\nvar cell${i}=Cell${i}.new(${i})\n`;
  updates.push(`cell${i}.value++`);
}
objects+='@export\ndef run { '+updates.join('\n')+' }';
const integrity=emit(objects,{jsIntegrityTags:true});
const guard=closureParameters(integrity)[1];
const tags=(integrity.match(new RegExp(escapeRegExp(guard)+'\\(this,1\\)','g'))||[]).length;
assert(tags>0 && tags<=10, 'Integrity tagging exceeds quarter-type budget: '+tags);
const tagged={};vm.runInNewContext(integrity,tagged);tagged.run();

const text=Array.from({length:2048},(_,i)=>String.fromCharCode(32+(i*37+i*i)%95)).join('');
const encoded=emit('@export\ndef text string { return '+JSON.stringify(text)+' }',{jsObfuscateStrings:true});
assert(encoded.length<text.length*2.2,'String encoding still uses a bloated integer pool');
let characters=0;
const realm=vm.createContext({});
vm.runInContext('originalChars=String.fromCharCode',realm);
realm.StringChars=function(...args){characters+=args.length;return realm.originalChars(...args);};
vm.runInContext('String.fromCharCode=StringChars',realm);
vm.runInContext(encoded,realm);
assert.strictEqual(realm.text(),text);
const first=characters;
assert(first>=text.length);
for(let i=0;i<20;i++) assert.strictEqual(realm.text(),text);
assert.strictEqual(characters,first,'Repeated string decode bypassed the cache');
// Varint packing preserves every UTF-16 code unit, including lone surrogates.
const units=Array.from({length:65536},(_,i)=>String.fromCharCode(i)).join('');
const quoted=JSON.stringify(units).replace(/\\b/g,'\\x08').replace(/\\f/g,'\\x0c')
  .replace(/\\u([0-9a-f]{4})/g,(_,hex)=>parseInt(hex,16)<256?'\\x'+hex.slice(2):String.fromCharCode(parseInt(hex,16)));
const unicode=emit('@export\ndef all string { return '+quoted+' }',{jsObfuscateStrings:true});
const u={};vm.runInNewContext(unicode,u);assert.strictEqual(u.all(),units);assert.strictEqual(u.all(),units);
console.log('Obfuscation budgets, inline MBA, and compact cached strings passed');
