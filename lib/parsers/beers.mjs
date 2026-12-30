import { parse } from 'node-html-parser';
import { parseAbbreviatedNumber } from '../utils.mjs';

/**
 * Parse beer-level stats and metadata from a beer detail page
 * (e.g. https://untappd.com/b/brewery-name/beer-id).
 */
export function parseBeerDetails(html) {
  const root = parse(html);
  const content = root.querySelector('.content');

  const globalCaps = content?.querySelector('.details .caps[data-rating]');
  const globalRating = globalCaps
    ? Number(globalCaps.getAttribute('data-rating'))
    : null;

  const abvText = content?.querySelector('p.abv')?.textContent.trim() || '';
  const abvMatch = abvText.match(/([\d.]+)\s*%/);
  const abv = abvMatch ? Number(abvMatch[1]) : null;

  const ibuText = content?.querySelector('p.ibu')?.textContent.trim() || '';
  const ibuMatch = ibuText.match(/(\d+)\s*IBU/);
  const ibu = ibuMatch ? Number(ibuMatch[1]) : null;

  const style = content?.querySelector('p.style')?.textContent.trim() || null;

  const ratersText = content?.querySelector('p.raters')?.textContent.trim() || '';
  const ratersMatch = ratersText.match(/([\d,]+)\s*Rating/i);
  const totalRatings = ratersMatch
    ? Number(ratersMatch[1].replace(/,/g, ''))
    : null;

  const stats = {};
  content?.querySelectorAll('.stats p').forEach((p) => {
    const label = (p.querySelector('.stat')?.textContent.trim() || '')
      .replace(/\s*\(.*\)/, '')
      .toLowerCase();
    const rawValue = p.querySelector('.count')?.textContent || '';

    if (label && rawValue.trim() && !label.includes('you')) {
      stats[label] = parseAbbreviatedNumber(rawValue) || 0;
    }
  });

  return {
    global_rating: globalRating,
    global_rating_count: totalRatings,
    abv,
    ibu,
    style,
    total_checkins: stats.total || null,
    unique_users: stats.unique || null,
    monthly_checkins: stats.monthly || null,
  };
}
