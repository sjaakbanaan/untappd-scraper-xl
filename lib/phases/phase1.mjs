import { USER, DELAY_MS, sleep } from '../config.mjs';
import { fetchPage } from '../fetch.mjs';
import { parseCheckins } from '../parsers/checkins.mjs';
import { clearProgress, loadProgress, saveProgress, saveOutput } from '../storage.mjs';
import { measurePhase, reportOutput } from '../metrics.mjs';
import { phase2 } from './phase2.mjs';
import { phase3 } from './phase3.mjs';
import { phase4 } from './phase4.mjs';
import { initLog } from '../logger.mjs';

export async function phase1(includeFlavors, feedOnly) {
  initLog('Full scrape');
  const state = loadProgress();
  const { checkins } = state;

  if (!state.feedComplete) {
    await measurePhase('Feed', () => collectFeed(state));
  }

  await measurePhase('Write feed snapshot', () => saveOutput(checkins));
  reportOutput('Check-in JSON');

  if (!feedOnly && checkins.length > 0) {
    const beerErrors = await measurePhase('Beer details', () => phase2(checkins));
    const locationErrors = await measurePhase('Venue and brewery details', () => phase3(checkins));
    const flavorErrors = includeFlavors
      ? await measurePhase('Flavor profiles', () => phase4(checkins))
      : 0;
    await measurePhase('Write enriched snapshot', () => saveOutput(checkins));
    if (beerErrors || locationErrors || flavorErrors) {
      console.warn('Some details failed. Run the full scrape again to resume enrichment.');
      process.exitCode = 1;
      return;
    }
    reportOutput('Enriched JSON');
  }

  clearProgress();
}

async function collectFeed(state) {
  const { checkins } = state;
  const seenIds = new Set(checkins.map((checkin) => checkin.checkin_id));
  let emptyPages = 0;

  console.log('📋 Collecting full check-in feed…');
  while (true) {
    const url = state.cursor
      ? `https://untappd.com/profile/more_feed/${USER}/${state.cursor}?v2=true`
      : `https://untappd.com/user/${USER}`;
    const html = await fetchPage(url);
    const page = parseCheckins(html);
    if (page.length === 0) {
      if (++emptyPages < 3) {
        console.log('⚠️ Empty page, retrying…');
        await sleep(DELAY_MS * 2);
        continue;
      }
      break;
    }

    emptyPages = 0;
    const nextCursor = Math.min(...page.map((checkin) => checkin.checkin_id));
    if (!Number.isSafeInteger(nextCursor) || nextCursor <= 0 ||
        (state.cursor !== null && nextCursor >= state.cursor)) {
      throw new Error(`The feed cursor did not advance (received ${nextCursor}). Progress was kept.`);
    }

    const previousCount = checkins.length;
    for (const checkin of page) {
      if (seenIds.has(checkin.checkin_id)) continue;
      seenIds.add(checkin.checkin_id);
      checkins.push(checkin);
    }
    state.cursor = nextCursor;
    saveProgress(state);
    console.log(`   → ${checkins.length - previousCount} new | ${checkins.length} total`);
    await sleep(DELAY_MS);
  }

  state.feedComplete = true;
  saveProgress(state);
}
