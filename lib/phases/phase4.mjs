import { CHECKIN_CONCURRENCY, CHECKIN_DELAY_MS } from '../config.mjs';
import { fetchPage, pool } from '../fetch.mjs';
import { countMetric } from '../metrics.mjs';
import { parseCheckinFlavors } from '../parsers/checkin-detail.mjs';
import { hasCheckinDetails, writeCheckinDetails } from '../db.mjs';

/**
 * Phase 4: Fetch individual checkin pages to extract flavor profiles.
 * Only runs when --include-flavors is passed.
 */
export async function phase4(allCheckins) {
  const uniqueCheckins = new Map(
    allCheckins.filter((c) => c.checkin_id).map((c) => [c.checkin_id, c])
  );
  const toFetch = [...uniqueCheckins.values()].filter((c) => !hasCheckinDetails(c.checkin_id));
  countMetric('cacheHits', uniqueCheckins.size - toFetch.length);
  countMetric('cacheMisses', toFetch.length);
  if (toFetch.length === 0) return 0;

  console.log(
    `\n🌶️   Phase 4: Fetching flavor profiles for ${toFetch.length} checkin(s) [${CHECKIN_CONCURRENCY} worker(s)]…`
  );

  try {
    const { done, errorCount } = await pool(
      toFetch,
      'Checkin',
      toFetch.length,
      0,
      CHECKIN_CONCURRENCY,
      async (c) => {
        const html = await fetchPage(c.checkin_url);
        const flavor = parseCheckinFlavors(html);
        writeCheckinDetails(c.checkin_id, { flavor });
      },
      CHECKIN_DELAY_MS
    );
    process.stdout.write('\n');
    console.log(`   ✅ ${done - errorCount} checkins fetched, ${errorCount} errors`);
    return errorCount;
  } catch (err) {
    process.stdout.write('\n');
    throw err;
  }
}
