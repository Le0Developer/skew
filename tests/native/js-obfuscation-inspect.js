// Inspect helper structure in tests without assigning production role names.
const assert = require('assert');
const identifier = '[A-Za-z_$][\\w$]*';
function decoderName(code) {
  const match = code.match(new RegExp('function\\s+(' + identifier + ')\\(' + identifier + ',' + identifier + ',' + identifier + '\\)\\{var [^;]+;if\\((' + identifier + ')!==void 0\\)return \\2;'));
  assert(match, code);
  return match[1];
}
function readerName(code) {
  const match = code.match(new RegExp('function\\s+(' + identifier + ')\\((' + identifier + '),(' + identifier + ')\\)\\{var ' + identifier + '=\\2\\.length,'));
  assert(match, code);
  return match[1];
}
function flowNames(code) {
  const match = code.match(new RegExp('switch\\((' + identifier + ')\\^(' + identifier + ')\\)'));
  assert(match, code);
  return [match[1], match[2]];
}
function closureParameters(code) {
  const match = code.match(/^\(function\(([^)]*)\)/);
  assert(match, code);
  return match[1].split(',').map(s => s.trim());
}
function escapeRegExp(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
module.exports = {identifier, decoderName, readerName, flowNames, closureParameters, escapeRegExp};
