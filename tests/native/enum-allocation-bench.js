// Steady-state microbenchmark of tagged enum allocation strategies.
// node tests/native/enum-allocation-bench.js --output=out/enum-allocation-bench.json
// Each strategy/scenario runs in a fresh process. This models emitted JS;
// it does not change the compiler or benchmark a complete application.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');
const {performance} = require('perf_hooks');

const kinds = ['assign', 'literal', 'constructor'];
const scenarios = ['option-immediate', 'result-immediate', 'option-retain', 'result-retain', 'option-match', 'result-match'];
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function factories(kind) {
  // Private Result variants have distinct typed payload fields in Skew.
  // Keep the same tag/payload keys and order across all three strategies.
  if (kind === 'assign') return {
    none() { const x = {}; x.t = 0; return x; },
    some(value) { const x = {}; x.t = 1; x.v = value; return x; },
    ok(value) { const x = {}; x.t = 0; x.v = value; return x; },
    err(error) { const x = {}; x.t = 1; x.e = error; return x; },
  };
  if (kind === 'literal') return {
    none() { return {t: 0}; },
    some(value) { return {t: 1, v: value}; },
    ok(value) { return {t: 0, v: value}; },
    err(error) { return {t: 1, e: error}; },
  };
  function None() { this.t = 0; }
  function Some(value) { this.t = 1; this.v = value; }
  function Ok(value) { this.t = 0; this.v = value; }
  function Err(error) { this.t = 1; this.e = error; }
  return {
    none() { return new None(); },
    some(value) { return new Some(value); },
    ok(value) { return new Ok(value); },
    err(error) { return new Err(error); },
  };
}

function worker({kind, scenario, options}) {
  assert(global.gc, 'Worker must run with --expose-gc');
  const {none, some, ok, err} = factories(kind);
  const option = scenario.startsWith('option-');
  const immediate = scenario.endsWith('-immediate');
  const matchOnly = scenario.endsWith('-match');
  const n = immediate ? options.iterations : options.values;
  const scans = matchOnly ? options.scans : 1;
  function makeOption(count) {
    const values = new Array(count);
    for (let i = 0; i < count; i++) values[i] = (i & 3) === 0 ? none() : some(i);
    return values;
  }
  function makeResult(count) {
    const values = new Array(count);
    for (let i = 0; i < count; i++) values[i] = (i & 7) === 0 ? err(i) : ok(i);
    return values;
  }
  function sumOption(values) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      const x = values[i];
      sum = (sum + (x.t === 1 ? x.v : -1)) | 0;
    }
    return sum;
  }
  function sumResult(values) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      const x = values[i];
      sum = (sum + (x.t === 0 ? x.v : -x.e)) | 0;
    }
    return sum;
  }
  function immediateOption(count) {
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const x = (i & 3) === 0 ? none() : some(i);
      sum = (sum + (x.t === 1 ? x.v : -1)) | 0;
    }
    return sum;
  }
  function immediateResult(count) {
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const x = (i & 7) === 0 ? err(i) : ok(i);
      sum = (sum + (x.t === 0 ? x.v : -x.e)) | 0;
    }
    return sum;
  }
  const make = option ? makeOption : makeResult;
  const sum = option ? sumOption : sumResult;
  const immediateRun = option ? immediateOption : immediateResult;
  const retained = matchOnly ? make(n) : null;
  global.__retained = retained;
  let expected = 0;
  for (let i = 0; i < n; i++) {
    expected = (expected + (option ? ((i & 3) === 0 ? -1 : i) : ((i & 7) === 0 ? -i : i))) | 0;
  }
  expected = Math.imul(expected, scans);
  function run() {
    if (immediate) return immediateRun(n);
    if (!matchOnly) return sum(make(n));
    let total = 0;
    for (let j = 0; j < scans; j++) total = (total + sum(retained)) | 0;
    return total;
  }
  global.gc();
  for (let i = 0; i < options.warmup; i++) {
    if (options.gcBeforeSample) global.gc();
    assert.strictEqual(run(), expected);
  }
  const samples = [];
  for (let i = 0; i < options.samples; i++) {
    // Default: natural GC, including its pauses. The optional GC-normalized
    // mode excludes preparatory full GC and uses it for warmup as well.
    if (options.gcBeforeSample) global.gc();
    const start = performance.now();
    const result = run();
    samples.push(performance.now() - start);
    assert.strictEqual(result, expected);
  }
  const memory = [];
  if (scenario.endsWith('-retain')) {
    // Exclude the backing array; retain all variant objects through the GC.
    for (let sample = 0; sample < 3; sample++) {
      global.__memory = null;
      global.gc();
      const values = new Array(n);
      global.__memory = values;
      global.gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < n; i++) {
        values[i] = option ? ((i & 3) === 0 ? none() : some(i)) : ((i & 7) === 0 ? err(i) : ok(i));
      }
      global.gc();
      memory.push((process.memoryUsage().heapUsed - before) / n);
      assert.strictEqual(sum(values), expected);
    }
  }
  return {kind, scenario, samplesMs: samples, medianMs: median(samples), meanMs: samples.reduce((a, b) => a + b) / samples.length, checksum: expected,
    bytesPerValue: memory.length ? median(memory) : null, memorySamples: memory};
}

if (process.argv[2] === '--worker') {
  process.stdout.write(JSON.stringify(worker(JSON.parse(process.argv[3]))));
} else {
  const options = {rounds: 3, samples: 15, warmup: 10, iterations: 5000000, values: 500000, scans: 20, gcBeforeSample: false};
  let output;
  let selectedScenarios = scenarios;
  for (const arg of process.argv.slice(2)) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'output') output = value;
    else if (key === 'gc-before-sample') {
      assert(value === 'true' || value === 'false', 'Invalid GC mode');
      options.gcBeforeSample = value === 'true';
    }
    else if (key === 'scenarios') {
      selectedScenarios = value.split(',');
      assert(selectedScenarios.length && selectedScenarios.every(s => scenarios.includes(s)), 'Invalid scenarios');
    }
    else {
      assert(key in options && Number.isSafeInteger(+value) && +value > 0, 'Unknown or invalid option: ' + arg);
      options[key] = +value;
    }
  }
  const runs = [];
  let seed = 0x581ce;
  function random() { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; }
  for (let round = 0; round < options.rounds; round++) {
    const jobs = selectedScenarios.flatMap(scenario => kinds.map(kind => ({kind, scenario, options})));
    for (let i = jobs.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [jobs[i], jobs[j]] = [jobs[j], jobs[i]];
    }
    for (const job of jobs) {
      const child = spawnSync(process.execPath, ['--expose-gc', __filename, '--worker', JSON.stringify(job)], {encoding: 'utf8'});
      assert.strictEqual(child.status, 0, child.stderr);
      runs.push({...JSON.parse(child.stdout), round});
    }
    process.stderr.write('Completed fresh-process round ' + (round + 1) + '/' + options.rounds + '\n');
  }
  const summary = selectedScenarios.map(scenario => {
    const representations = Object.fromEntries(kinds.map(kind => {
      const group = runs.filter(r => r.scenario === scenario && r.kind === kind);
      const ms = group.map(r => r.medianMs);
      return [kind, {medianMs: median(ms), meanMs: group.reduce((a, r) => a + r.meanMs, 0) / group.length,
        minProcessMedianMs: Math.min(...ms), maxProcessMedianMs: Math.max(...ms),
        bytesPerValue: group[0].bytesPerValue === null ? null : median(group.map(r => r.bytesPerValue))}];
    }));
    assert.strictEqual(new Set(runs.filter(r => r.scenario === scenario).map(r => r.checksum)).size, 1);
    return {scenario, representations};
  });
  const report = {timestamp: new Date().toISOString(), runtime: {node: process.version, v8: process.versions.v8,
    platform: process.platform, arch: process.arch, cpu: os.cpus()[0].model}, options: {...options, scenarios: selectedScenarios}, summary, runs};
  if (output) {
    fs.mkdirSync(path.dirname(output), {recursive: true});
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({runtime: report.runtime, options}, null, 2));
  console.table(summary.map(({scenario, representations: r}) => ({scenario,
    'assign ms': r.assign.medianMs.toFixed(3), 'literal ms': r.literal.medianMs.toFixed(3),
    'constructor ms': r.constructor.medianMs.toFixed(3),
    'literal speedup': (r.assign.medianMs / r.literal.medianMs).toFixed(2) + 'x',
    'constructor speedup': (r.assign.medianMs / r.constructor.medianMs).toFixed(2) + 'x'})));
  console.table(summary.filter(r => r.scenario.endsWith('-retain')).map(({scenario, representations: r}) => ({scenario,
    'assign bytes/value': r.assign.bytesPerValue.toFixed(1), 'literal bytes/value': r.literal.bytesPerValue.toFixed(1),
    'constructor bytes/value': r.constructor.bytesPerValue.toFixed(1)})));
}
