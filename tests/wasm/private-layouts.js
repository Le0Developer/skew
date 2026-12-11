// Private struct layouts contain numeric tracing data, never JS member names.
const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@jsclass
@import
@rename("EventTarget")
class NativeHost { def new }
var owners = dynamic.WeakMap.new()
class OpaqueController {
  var privateWeakRootName dynamic
  var privateWeakOptionsName PrivateBase
  def new(payload dynamic) { privateWeakRootName = payload
    privateWeakOptionsName = PrivateBase.new(13, payload) }
  def read int { return privateWeakOptionsName.privateComputeName }
  def readPayload dynamic { return privateWeakRootName }
}
@export
class Host : NativeHost {
  def new(payload dynamic) { super
    owners.set(dynamic.this, OpaqueController.new(payload)) }
  def read int { return (owners.get(dynamic.this) as OpaqueController).read }
  def readPayload dynamic { return (owners.get(dynamic.this) as OpaqueController).readPayload }
}
class DynamicView { var visibleDynamicName = 17 }
@export
def dynamicView dynamic { return DynamicView.new as dynamic }

class PrivateBase {
  var privateScalarName int
  var privatePayloadName dynamic
  def new(value int, payload dynamic) { privateScalarName = value
    privatePayloadName = payload }
  def privateComputeName int { return privateScalarName }
  def readPayload dynamic { return privatePayloadName }
}
class PrivateChild : PrivateBase {
  var privateChildName PrivateBase
  def new(child PrivateBase, payload dynamic) { super(7, payload)
    privateChildName = child }
  over privateComputeName int { return super + privateChildName.privateComputeName }
}
var root PrivateBase
@export
def initialize(payload dynamic) { root = PrivateChild.new(PrivateBase.new(5, payload), payload) }
@export
def result int { return root.privateComputeName }
@export
def payload dynamic { return root.readPayload }
@export
def isChild bool { return root is PrivateChild }
@export
def churn {
  for i in 0..100 { PrivateBase.new(i, null) }
}
@export
class PublicValue {
  var publicField = 9
  def publicMethod int { return publicField }
}
class ReturnedValue {
  var returnedField = 11
}
@export
def returned ReturnedValue { return ReturnedValue.new }
@export
def returnedFactory fn() ReturnedValue { return => ReturnedValue.new }
@export
def returnedList List<ReturnedValue> { return [ReturnedValue.new] }
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'private.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  const code = result.outputs[0].contents;
  for (const name of ['privateScalarName', 'privatePayloadName', 'privateChildName', 'privateComputeName', 'privateWeakRootName', 'privateWeakOptionsName']) {
    assert(!code.includes(name), 'private member leaked into JS: ' + name);
  }
  assert(!code.includes('"fields"'), 'field-name descriptor array must not be emitted');
  assert(!code.includes('"refs"'), 'reference descriptor arrays belong in WASM');
  assert(!code.includes('"methods"'), 'dispatch metadata belongs in WASM');
  const context = vm.createContext({EventTarget});
  vm.runInContext(code, context);
  const payload = {retained: true};
  context.initialize(payload);
  const host = new context.Host(payload);
  for (let i = 0; i < 5; i++) {
    context.churn();
    assert.strictEqual(context.result(), 12);
    assert.strictEqual(context.payload(), payload);
    assert.strictEqual(context.isChild(), true);
    assert.strictEqual(host.read(), 13);
    assert.strictEqual(host.readPayload(), payload);
  }
  const publicValue = new context.PublicValue();
  assert.strictEqual(publicValue.publicField, 9);
  publicValue.publicField = 21;
  assert.strictEqual(publicValue.publicMethod(), 21);
  assert.strictEqual(context.dynamicView().visibleDynamicName, 17);
  const returned = context.returned();
  assert.strictEqual(returned.returnedField, 11);
  returned.returnedField = 23;
  assert.strictEqual(returned.returnedField, 23);
  assert.strictEqual(context.returnedFactory()().returnedField, 11);
  assert.strictEqual(context.returnedList()[0].returnedField, 11);
  console.log(JSON.stringify(flags) + ' private layout tests passed');
}
