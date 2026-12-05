import { existsSync, readFileSync } from 'fs';
import { USER, OUTPUT_FILE, DELAY_MS, sleep } from '../config.mjs';
import { fetchPage } from '../fetch.mjs';
import { parseCheckins } from '../parsers/checkins.mjs';
import { saveOutput } from '../storage.mjs';
import { phase2 } from './phase2.mjs';
import { phase3 } from './phase3.mjs';
import { phase4 } from './phase4.mjs';
import { measurePhase, reportOutput } from '../metrics.mjs';
import { phase1 } from './phase1.mjs';
import { initLog } from '../logger.mjs';

/**
 * Incremental scrape: fetch only checkins newer than the existing output file.
 * Stops as soon as a checkin_id that already exists is encountered.
 * Merges new checkins with the existing list and saves the combined output.
 *
 * On first run (no output file) this silently becomes a full scrape.
 */
export async function phaseIncremental(includeFlavors, feedOnly) {
  if (!existsSync(OUTPUT_FILE)) return phase1(includeFlavors, feedOnly);
  initLog('Incremental scrape');
  // ── Load existing checkins ───────────────────────────────────────────────
  let existingCheckins;
  let knownIds;

  try {
    const data = JSON.parse(readFileSync(OUTPUT_FILE, 'utf-8'));
    existingCheckins = data.checkins;
    knownIds = new Set(existingCheckins.map((c) => c.checkin_id));
    console.log(`📂 Loaded ${existingCheckins.length} existing checkins — scraping for new ones…\n`);
  } catch {
    console.warn('⚠️ Could not read existing output file, starting a full scrape.');
    return phase1(includeFlavors, feedOnly);
  }

  const newCheckins = await measurePhase('Feed', () => collectNewCheckins(knownIds));
  if (newCheckins.length === 0) {
    console.log('\n✅ Already up to date — no new checkins found.');
    return;
  }

  const merged = [...newCheckins, ...existingCheckins];
  if (!feedOnly) {
    await measurePhase('Beer details', () => phase2(newCheckins));
    await measurePhase('Venue and brewery details', () => phase3(newCheckins));
    if (includeFlavors) await measurePhase('Flavor profiles', () => phase4(newCheckins));
  }
  await measurePhase('Write output', () => saveOutput(merged));
  reportOutput(feedOnly ? 'Check-in JSON' : 'Incremental JSON');
  const rated = newCheckins.filter((c) => c.rating !== null).length;
  const toasts = newCheckins.reduce((sum, c) => sum + (c.toasts?.count || 0), 0);
  const badges = newCheckins.reduce((sum, c) => sum + (c.badges?.length || 0), 0);
  console.log(`\n📊 New checkins: ${newCheckins.length} | ${rated} rated | ${toasts} toasts | ${badges} badges`);
}

async function collectNewCheckins(knownIds) {
  // ── Paginate until a known checkin is hit ────────────────────────────────
  const newCheckins = [];
  const seenThisRun = new Set();
  let cursor = null;
  let pageNum = 0;
  let emptyPages = 0;
  let reachedKnown = false;

  while (!reachedKnown) {
    pageNum++;
    const url = cursor
      ? `https://untappd.com/profile/more_feed/${USER}/${cursor}?v2=true`
      : `https://untappd.com/user/${USER}`;

    console.log(
      `📄  Page ${pageNum} ${
        cursor ? `(cursor: ${cursor})` : '(initial page)'
      }…`
    );

    const html = await fetchPage(url);
    const checkins = parseCheckins(html);

    if (checkins.length === 0) {
      if (++emptyPages >= 3) {
        console.log(`   → Feed exhausted after ${pageNum} pages.`);
        break;
      }
      console.log('⚠️   Empty page, retrying…');
      await sleep(DELAY_MS * 2);
      continue;
    }

    emptyPages = 0;
    let newOnThisPage = 0;

    for (const c of checkins) {
      if (knownIds.has(c.checkin_id)) {
        reachedKnown = true;
        break;
      }
      if (seenThisRun.has(c.checkin_id)) continue;
      newCheckins.push(c);
      seenThisRun.add(c.checkin_id);
      newOnThisPage++;
    }

    console.log(
      `   → ${checkins.length} on page | ${newOnThisPage} new | ${newCheckins.length} total new`
    );

    if (!reachedKnown) {
      const nextCursor = Math.min(...checkins.map((c) => c.checkin_id));
      if (!Number.isSafeInteger(nextCursor) || nextCursor <= 0 ||
          (cursor !== null && nextCursor >= cursor)) {
        throw new Error(`The feed cursor did not advance (received ${nextCursor}).`);
      }
      cursor = nextCursor;
      await sleep(DELAY_MS);
    }
  }
  return newCheckins;
}
