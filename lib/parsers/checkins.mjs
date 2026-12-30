import { parse } from 'node-html-parser';
import { USER } from '../config.mjs';

/**
 * Parse all checkin items from a profile feed page (initial or paginated).
 */
export function parseCheckins(html) {
  const root = parse(html);
  const checkins = [];

  root.querySelectorAll('.item[data-checkin-id]').forEach((el) => {
    const checkinId = Number(el.getAttribute('data-checkin-id'));

    // Text block: "User is drinking a Beer by Brewery at Venue"
    const textBlocks = el.querySelectorAll(
      '.checkin .top p.text, .checkin .top .text'
    );
    const textLinks = textBlocks.flatMap((block) =>
      block.querySelectorAll('a')
    );

    // Beer
    const beerLinks = textBlocks.flatMap((block) =>
      block.querySelectorAll('a[href*="/b/"]')
    );
    const $beerLink = beerLinks[0];
    const beerName = beerLinks
      .map((a) => a.textContent)
      .join('')
      .trim();
    const beerHref = $beerLink?.getAttribute('href');
    const beerUrl = beerHref ? `https://untappd.com${beerHref}` : null;

    // Brewery
    const $breweryLink = textLinks.find((a) => {
      const href = a.getAttribute('href') || '';
      return (
        !href.includes('/b/') &&
        !href.includes('/v/') &&
        !href.includes('/user/') &&
        href !== '#'
      );
    });
    const breweryName = $breweryLink?.textContent.trim() || '';
    const breweryHref = $breweryLink?.getAttribute('href');
    const breweryUrl = breweryHref ? `https://untappd.com${breweryHref}` : null;

    // Venue
    const venueLinks = textBlocks.flatMap((block) =>
      block.querySelectorAll('a[href*="/v/"]')
    );
    const $venueLink = venueLinks[0];
    const venueName = $venueLink?.textContent.trim() || null;
    const venueHref = $venueLink?.getAttribute('href');
    const venueUrl = venueHref ? `https://untappd.com${venueHref}` : null;

    // Purchased at
    const $purchased = el.querySelector(
      '.checkin-comment p.purchased a'
    );
    const purchasedAt = $purchased
      ? {
          name: $purchased.textContent.trim(),
          url: `https://untappd.com${$purchased.getAttribute('href')}`,
        }
      : null;

    // Rating
    const caps = el.querySelectorAll('.caps[data-rating]');
    const rating = caps.length
      ? Number(caps[0].getAttribute('data-rating'))
      : null;

    // Serving type
    const servingSpans = el.querySelectorAll('p.serving span');
    const servingType = servingSpans.length
      ? servingSpans
          .map((span) => span.textContent)
          .join('')
          .trim()
      : null;

    // User comment
    const commentBlock = el.querySelector('.checkin-comment')?.clone();
    if (commentBlock) {
      commentBlock
        .querySelectorAll(
          'p.purchased, .rating-serving, .tagged-friends, .badge, span.badge'
        )
        .forEach((node) => node.remove());
    }
    const commentText = (commentBlock?.textContent || '')
      .trim()
      .replace(/\s+/g, ' ');
    const comment = commentText || null;

    // Timestamp
    const timeEl = el.querySelectorAll('a.time, a.timezoner, .time.timezoner')[0];
    const dateStr = timeEl?.textContent.trim() || '';
    let createdAt = null;
    if (dateStr) {
      try {
        const d = new Date(dateStr);
        createdAt = isNaN(d.getTime()) ? dateStr : d.toISOString();
      } catch {
        createdAt = dateStr;
      }
    }

    // Photo
    const $photo = el.querySelector('.photo img, .checkin-media img');
    const photoUrl =
      $photo?.getAttribute('data-original') ||
      $photo?.getAttribute('src') ||
      null;

    // Beer label image
    const $label = el.querySelector('.top .label img, .top a.label img');
    const labelUrl =
      $label?.getAttribute('data-original') ||
      $label?.getAttribute('src') ||
      null;

    // Toasts
    const cheersEls = el.querySelectorAll('.cheers');
    const toastCount =
      Number(
        cheersEls
          .flatMap((cheers) => cheers.querySelectorAll('.count span'))
          .map((span) => span.textContent)
          .join('')
          .trim()
      ) || 0;
    const toastUsers = [];
    cheersEls
      .flatMap((cheers) => cheers.querySelectorAll('a.user-toasts'))
      .forEach((a) => {
        const username = a.getAttribute('data-user-name');
        if (username) toastUsers.push(username);
      });

    // Tagged friends
    const taggedFriends = [];
    el.querySelectorAll(".tagged-friends a[href*='/user/']").forEach((a) => {
      const href = a.getAttribute('href') || '';
      const username = href.split('/user/')[1]?.replace(/\/$/, '');
      if (username) taggedFriends.push(username);
    });

    // Badges
    const badges = [];
    el.querySelectorAll('span.badge').forEach((badge) => {
      const badgeText = badge
        .querySelectorAll('span')
        .map((span) => span.textContent)
        .join('')
        .trim();
      const $badgeImg = badge.querySelector('img');
      const badgeImageUrl = $badgeImg?.getAttribute('src') || null;
      const badgeName =
        $badgeImg?.getAttribute('alt') ||
        badgeText.replace(/^Earned the\s+/, '').replace(/\s+badge!$/, '');

      if (badgeText || badgeName) {
        badges.push({
          name: badgeName,
          text: badgeText,
          image_url: badgeImageUrl,
        });
      }
    });

    checkins.push({
      checkin_id: checkinId,
      checkin_url: `https://untappd.com/user/${USER}/checkin/${checkinId}`,
      created_at: createdAt,
      beer: {
        name: beerName || null,
        url: beerUrl,
        label_url: labelUrl,
      },
      brewery: {
        name: breweryName || null,
        url: breweryUrl,
      },
      venue: venueName ? { name: venueName, url: venueUrl } : null,
      purchased_at: purchasedAt,
      rating,
      serving_type: servingType,
      comment,
      photo_url: photoUrl,
      toasts: { count: toastCount, users: toastUsers },
      comment_count: el.querySelectorAll(
        '.comments .comments-container .comment'
      ).length,
      tagged_friends: taggedFriends,
      badges,
    });
  });

  return checkins;
}
