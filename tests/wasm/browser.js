// Load after browser.sk in a real browser.
(() => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const tag = 'skew-wasm-widget';
  customElements.define(tag, WasmChildElement);
  const element = document.createElement(tag);
  check(element instanceof HTMLElement, 'native HTMLElement identity');
  check(element instanceof WasmElement, 'Skew base identity');
  check(element instanceof WasmChildElement, 'Skew derived identity');
  check(window.constructedElement === element, 'constructor dynamic receiver');
  check(element.receiver() === element && element.forwardedReceiver() === element, 'method dynamic receiver');
  check(element.shadowRoot === null, 'closed shadow root attached');
  check(element.extra === 3 && element.connectedCount === 0, 'constructor fields');
  check(element.readTag() === tag.toUpperCase(), 'native DOM getter');
  document.body.appendChild(element);
  check(element.connectedCount === 1 && element.textContent === 'connected', 'connectedCallback');
  element.remove();
  check(element.disconnectedCount === 1, 'disconnectedCallback');
  const direct = new WasmChildElement();
  check(direct instanceof HTMLElement && direct.extra === 3, 'direct construction');
  check(window.constructedElement === direct && direct.receiver() === direct, 'direct constructor receiver');
  document.body.dataset.result = 'passed';
  document.body.textContent = 'WASM custom element tests passed';
})();
