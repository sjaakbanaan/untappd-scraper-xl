const startedAt = performance.now();
const phases = new Map();
let activePhase;

export function countMetric(name, amount = 1) {
  if (activePhase) activePhase[name] += amount;
}

export async function measuredFetch(url, options) {
  countMetric('requests');
  const response = await fetch(url, options);
  if (response.status === 429) countMetric('rateLimits');
  return response;
}

export async function measurePhase(name, run) {
  const phase = {
    milliseconds: 0,
    requests: 0,
    rateLimits: 0,
    retries: 0,
    cooldownMs: 0,
    cacheHits: 0,
    cacheMisses: 0,
    failedItems: 0,
  };
  phases.set(name, phase);
  const started = performance.now();
  activePhase = phase;
  try {
    return await run();
  } finally {
    phase.milliseconds = performance.now() - started;
    activePhase = undefined;
  }
}

function seconds(milliseconds) {
  return `${(milliseconds / 1000).toFixed(2)}s`;
}

export function reportOutput(label) {
  console.log(`⏱  ${label} ready after ${seconds(performance.now() - startedAt)}`);
}

export function reportMetrics() {
  if (phases.size === 0) return;
  console.log('\nScrape timings');
  for (const [name, phase] of phases) {
    console.log(
      `  ${name}: ${seconds(phase.milliseconds)} | ${phase.requests} requests | ` +
      `${phase.rateLimits} HTTP 429 | ${phase.retries} rate-limit retries | ` +
      `${seconds(phase.cooldownMs)} cooldown | ` +
      `${phase.cacheHits} cache hits / ${phase.cacheMisses} misses | ` +
      `${phase.failedItems} failed items`
    );
  }
  console.log(`  Total: ${seconds(performance.now() - startedAt)}`);
}
