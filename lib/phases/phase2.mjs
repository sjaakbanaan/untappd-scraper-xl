import { CONCURRENCY } from '../config.mjs';
import { fetchPage, pool } from '../fetch.mjs';
import { parseBeerDetails } from '../parsers/beers.mjs';
import { extractBeerId, hasBeer, writeBeer } from '../db.mjs';
import { countMetric } from '../metrics.mjs';
import { cPhase, cSuccess } from '../colors.mjs';

/**
 * Phase 2: Fetch beer detail pages for any uncached beer URLs.
 */
export async function phase2(allCheckins) {
  const uniqueBeers = new Map();
  for (const { beer } of allCheckins) {
    const id = extractBeerId(beer?.url);
    if (id) uniqueBeers.set(id, beer.url);
  }
  const beerUrls = [...uniqueBeers.values()].filter((url) => !hasBeer(url));
  countMetric('cacheHits', uniqueBeers.size - beerUrls.length);
  countMetric('cacheMisses', beerUrls.length);
  if (beerUrls.length === 0) return 0;

  console.log('');
  console.log(
    cPhase(
      `🍺 Phase 2: Fetching ${beerUrls.length} new beer(s) [${CONCURRENCY} workers]..`
    )
  );

  try {
    const { done, errorCount } = await pool(
      beerUrls,
      'Beer',
      beerUrls.length,
      0,
      CONCURRENCY,
      async (url) => {
        const html = await fetchPage(url);
        writeBeer(url, parseBeerDetails(html));
      }
    );
    process.stdout.write('\n');
    console.log(cSuccess(`✅ ${done - errorCount} beers fetched, ${errorCount} errors`));
    return errorCount;
  } catch (err) {
    process.stdout.write('\n');
    throw err;
  }
}
