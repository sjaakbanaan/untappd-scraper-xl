import { CONCURRENCY, DELAY_MS, sleep } from '../config.mjs';
import { fetchPage, pool } from '../fetch.mjs';
import {
  parseVenueDetails,
  parseBreweryDetails,
  parseBreweryVenueUrl,
  reverseGeocode,
  forwardGeocode,
} from '../parsers/locations.mjs';
import {
  extractVenueId,
  extractBrewerySlug,
  hasLocation,
  writeLocation,
  readLocation,
  hasBrewery,
  writeBrewery,
  readBrewery,
} from '../db.mjs';
import { countMetric } from '../metrics.mjs';
import { logError } from '../logger.mjs';
import { cPhase, cSuccess } from '../colors.mjs';

// Virtual venues that have no real page and will always return 500.
// These are synthetic Untappd check-in locations — skip them entirely.
const SKIP_VENUE_URLS = new Set([
  'https://untappd.com/v/at-home/9917985', // "Untappd at Home"
]);

/**
 * Phase 3: Fetch venue and brewery detail pages for any uncached URLs.
 */
export async function phase3(allCheckins) {
  const venues = new Map();
  const breweries = new Map();
  for (const checkin of allCheckins) {
    for (const url of [checkin.venue?.url, checkin.purchased_at?.url]) {
      const id = extractVenueId(url);
      if (id && !SKIP_VENUE_URLS.has(url)) venues.set(id, url);
    }
    const breweryUrl = checkin.brewery?.url;
    const slug = extractBrewerySlug(breweryUrl);
    if (slug) breweries.set(slug, breweryUrl);
  }

  const venueUrls = [...venues.values()].filter((url) => !hasLocation(url));
  const breweryUrls = [...breweries.values()].filter((u) => {
    if (!hasBrewery(u)) return true;
    const data = readBrewery(u);
    // Re-process if coordinates are missing and it didn't previously fail permanently
    // and we haven't already confirmed no coords are available (no_coords sentinel)
    return data && data.lat === null && !data.failed && !data.no_coords;
  });

  const totalVenues = venueUrls.length;
  const totalBreweries = breweryUrls.length;
  const total = totalVenues + totalBreweries;

  countMetric('cacheHits', venues.size + breweries.size - total);
  countMetric('cacheMisses', total);
  if (total === 0) return 0;
  let errors = 0;

  console.log('');
  console.log(
    cPhase(
      `📍 Phase 3: Fetching ${totalVenues} venue(s) and ${totalBreweries} brewery(ies) [${CONCURRENCY} workers]...`
    )
  );

  try {
    // --- Venues ---
    if (venueUrls.length > 0) {
      const { done: vd, errorCount: ve } = await pool(
        venueUrls,
        'Location',
        total,
        0,
        CONCURRENCY,
        async (url) => {
          try {
            const html = await fetchPage(url);
            const details = parseVenueDetails(html);

            // Reverse-geocode lat/lng → authoritative city/country (English)
            if (details.lat != null && details.lng != null) {
              const geo = await reverseGeocode(details.lat, details.lng);
              if (geo) {
                details.city = geo.city || details.city;
                details.country = geo.country || details.country;
              }
            } else if (details.city) {
              // Fallback: Mapbox forward geocode if city is available (user rule: city is mandatory)
              const coords = await forwardGeocode(
                details.city,
                details.country
              );
              if (coords) {
                details.lat = coords.lat;
                details.lng = coords.lng;
              }
            }

            writeLocation(url, details);
          } catch (err) {
            if (err.status === 404 || err.status === 410) writeLocation(url, { failed: true });
            throw err; // let pool log it
          }
        }
      );
      process.stdout.write('\n');
      errors += ve;
      console.log(cSuccess(`✅ ${vd - ve} venues fetched, ${ve} errors`));
    }

    // --- Breweries (with venue sub-fetch for lat/lng) ---
    if (breweryUrls.length > 0) {
      const { done: bd, errorCount: be } = await pool(
        breweryUrls,
        'Brewery',
        total,
        totalVenues,
        CONCURRENCY,
        async (url) => {
          try {
            const html = await fetchPage(url);
            const breweryData = parseBreweryDetails(html);

            if (breweryData.lat === null) {
              const venueUrl = parseBreweryVenueUrl(html);
              if (venueUrl) {
                let venueDetails = readLocation(venueUrl);
                if (!venueDetails || venueDetails.failed) {
                  try {
                    await sleep(DELAY_MS);
                    const venueHtml = await fetchPage(venueUrl);
                    venueDetails = parseVenueDetails(venueHtml);

                    // Reverse-geocode the sub-fetched venue too
                    if (venueDetails.lat != null && venueDetails.lng != null) {
                      const vGeo = await reverseGeocode(
                        venueDetails.lat,
                        venueDetails.lng
                      );
                      if (vGeo) {
                        venueDetails.city = vGeo.city || venueDetails.city;
                        venueDetails.country =
                          vGeo.country || venueDetails.country;
                      }
                    }

                    writeLocation(venueUrl, venueDetails);
                  } catch (e) {
                    if (e.status !== 404 && e.status !== 410) throw e;
                    writeLocation(venueUrl, { failed: true });
                    console.warn(
                      `\n   ⚠️ Failed brewery venue ${venueUrl}: ${e.message}`
                    );
                    logError(`Failed brewery venue: ${e.message}`, venueUrl);
                  }
                }
                if (venueDetails?.lat != null) {
                  breweryData.lat = venueDetails.lat;
                  breweryData.lng = venueDetails.lng;
                }
              }
            }

            // Reverse-geocode lat/lng → English country (always), and city only
            // when it's missing from the Untappd title. When a city was already
            // extracted from the title we don't override it: brewery coordinates
            // are sometimes venue-linked approximations that may not match the
            // brewery's actual city.
            if (breweryData.lat != null && breweryData.lng != null) {
              const geo = await reverseGeocode(
                breweryData.lat,
                breweryData.lng
              );
              if (geo?.country) {
                breweryData.country = geo.country;
              }
              if (geo?.city && !breweryData.city) {
                breweryData.city = geo.city;
              }
            } else if (breweryData.city) {
              // Fallback: Mapbox forward geocode if city is available (user rule: city is mandatory)
              const coords = await forwardGeocode(
                breweryData.city,
                breweryData.country
              );
              if (coords) {
                breweryData.lat = coords.lat;
                breweryData.lng = coords.lng;
              }
            }

            // If lat is still null after all resolution attempts, mark as no_coords
            // so future runs don't try to re-fetch this brewery repeatedly.
            if (breweryData.lat === null) {
              breweryData.no_coords = true;
            }

            writeBrewery(url, breweryData);
          } catch (err) {
            if (err.status === 404 || err.status === 410) writeBrewery(url, { failed: true });
            throw err; // let pool log it
          }
        }
      );
      process.stdout.write('\n');
      errors += be;
      console.log(cSuccess(`✅ ${bd - be} breweries fetched, ${be} errors`));
    }
    return errors;
  } catch (err) {
    process.stdout.write('\n');
    throw err;
  }
}
