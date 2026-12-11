// Load after browser.sk in a real browser.
(() => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const tag = 'skew-wasm-widget';
  customElements.define(tag, WasmChildElement);
  const element = document.createElement(tag);
  check(element instanceof HTMLElement, 'native HTMLElement identity');
  check(element instanceof WasmElement, 'Skew base identity');
  check(element instanceof WasmChildElement, 'Skew derived identity');
  check(element.extra === 3 && element.connectedCount === 0, 'constructor fields');
  check(element.readTag() === tag.toUpperCase(), 'native DOM getter');
  document.body.appendChild(element);
  check(element.connectedCount === 1 && element.textContent === 'connected', 'connectedCallback');
  element.remove();
  check(element.disconnectedCount === 1, 'disconnectedCallback');
  const direct = new WasmChildElement();
  check(direct instanceof HTMLElement && direct.extra === 3, 'direct construction');
  document.body.dataset.result = 'passed';
  document.body.textContent = 'WASM custom element tests passed';
})();
