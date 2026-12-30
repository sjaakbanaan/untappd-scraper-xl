import { parse } from 'node-html-parser';

/**
 * Parse the flavor profile tags from an individual checkin page.
 * Returns an array of flavor strings, e.g. ["Hoppy", "Grapefruity"].
 */
export function parseCheckinFlavors(html) {
  const root = parse(html);
  const flavors = [];
  root.querySelectorAll('.flavor ul li span').forEach((el) => {
    const text = el.textContent.trim();
    if (text) flavors.push(text);
  });
  return flavors;
}

/**
 * Parse live activity stats from an individual checkin page.
 * Returns updated toasts (count + users) and comment_count.
 */
export function parseCheckinStats(html) {
  const root = parse(html);

  // Toasts
  const cheers = root.querySelector('.cheers');
  const toastCount =
    Number(
      cheers
        ? cheers
            .querySelectorAll('.count span')
            .map((el) => el.textContent)
            .join('')
            .trim()
        : ''
    ) || 0;
  const toastUsers = [];
  cheers?.querySelectorAll('a.user-toasts').forEach((a) => {
    const username = a.getAttribute('data-user-name');
    if (username) toastUsers.push(username);
  });

  // Comment count
  const commentCount = root.querySelectorAll(
    '.comments .comments-container .comment'
  ).length;

  return {
    toasts: { count: toastCount, users: toastUsers },
    comment_count: commentCount,
  };
}
