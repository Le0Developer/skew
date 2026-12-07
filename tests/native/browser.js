// Load after the compiled element.sk in a real browser.
(() => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  customElements.define('skew-native-widget', Widget);
  const widget = document.createElement('skew-native-widget');
  check(widget instanceof Widget, 'Widget instanceof');
  check(widget instanceof Object.getPrototypeOf(Widget), 'indirect instanceof');
  check(widget instanceof HTMLElement, 'native instanceof');
  check(widget.total() === 12, 'constructor initialization');
  document.body.appendChild(widget);
  check(widget.total() === 16, 'exported connectedCallback and inherited method');
  widget.remove();
  check(widget.total() === 23, 'exported disconnectedCallback');
  const constructed = new Widget();
  check(constructed instanceof HTMLElement && constructed.total() === 12, 'direct construction');
  document.body.dataset.result = 'passed';
  document.body.textContent = 'Native custom element tests passed';
})();
