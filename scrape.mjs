import { createRequire } from 'module';
import { USER, CONCURRENCY } from './lib/config.mjs';
import { phaseIncremental } from './lib/phases/incremental.mjs';
import { phase1 } from './lib/phases/phase1.mjs';
import { reportMetrics } from './lib/metrics.mjs';
import { phaseUpdateAll } from './lib/phases/update-all.mjs';

const require = createRequire(import.meta.url);
const { version: VERSION } = require('./package.json');

const INCLUDE_FLAVORS = process.argv.includes('--include-flavors');
const FULL_SCRAPE = process.argv.includes('--full');
const FEED_ONLY = process.argv.includes('--feed-only');
const UPDATE_STATS = process.argv.includes('--stats');

async function main() {
  if (FEED_ONLY && (INCLUDE_FLAVORS || UPDATE_STATS)) {
    throw new Error('--feed-only cannot be combined with --include-flavors or --stats.');
  }
  if (UPDATE_STATS) {
    if (INCLUDE_FLAVORS) {
      throw new Error('--include-flavors is not supported with --stats.');
    }
    console.log(
      `🔄 Untappd Scraper XL v${VERSION} — user: "${USER}" [--stats, concurrency: ${CONCURRENCY}]\n`
    );
    await phaseUpdateAll();
    return;
  }

  if (FULL_SCRAPE) {
    const flags = FEED_ONLY ? ' feed only' : INCLUDE_FLAVORS ? ' +flavors' : '';
    console.log(
      `🍺 Untappd Scraper XL v${VERSION} — user: "${USER}" [--full, concurrency: ${CONCURRENCY}${flags}]\n`
    );
    if (!INCLUDE_FLAVORS && !FEED_ONLY) {
      console.log(
        `ℹ️   Phase 4 (flavor profiles) skipped. Run with --include-flavors to enable it.\n`
      );
    }
    await phase1(INCLUDE_FLAVORS, FEED_ONLY);
    return;
  }

  // Default: incremental (new checkins only)
  const flags = FEED_ONLY ? ' feed only' : INCLUDE_FLAVORS ? ' +flavors' : '';
  console.log(
    `⚡ Untappd Scraper XL v${VERSION} — user: "${USER}" [incremental, concurrency: ${CONCURRENCY}${flags}]\n`
  );
  await phaseIncremental(INCLUDE_FLAVORS, FEED_ONLY);
}

try {
  await main();
} catch (error) {
  console.error(`❌ ${error.message}`);
  process.exitCode = 1;
} finally {
  reportMetrics();
}
