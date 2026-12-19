// Pure helpers for the cosmetics lookup page (no DOM, no network) so tests/find.test.mjs can run them.
//
// Security: the lookup shows a player's cosmetics to anyone who types the name. The page reads
// players/<key> in Firestore, a doc the brief tooling writes WITHOUT any item key (see syncPlayer in
// the mc_plugins_tag repo's server/deploy/brief-ops.mjs). Nothing here may ever build an edit link.

/**
 * The lookup doc id for a typed name: lowercase, so any capitalization matches, with a Bedrock
 * leading dot dropped and everything outside [a-z0-9_] folded to "_". Identical to playerKey in
 * the tooling's brief-ops.mjs; the two must stay in step.
 */
export function playerKey(name) {
  return String(name ?? '').trim().toLowerCase().replace(/^\./, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
}

/** A Firestore REST value to a plain value (only the kinds the player doc uses). */
function dec(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)]));
  return null;
}

/**
 * https or same-site relative only: a stored previewUrl never becomes a javascript: or data: link.
 * A backslash is refused anywhere because browsers read "/\host" as the protocol-relative "//host".
 */
export function safeUrl(u) {
  if (typeof u !== 'string') return '';
  const s = u.trim();
  if (s.includes('\\')) return '';
  return /^https:\/\//i.test(s) || /^\/(?!\/)/.test(s) ? s : '';
}

/** Items shown as a picture (an image file) versus a link (a page). */
export const isImageUrl = (u) => /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(u);

/**
 * The Firestore REST document of players/<key> to {player, items}. Only the known fields are copied,
 * so an unexpected field in the doc can never reach the page.
 */
export function decodePlayerDoc(doc) {
  const f = doc && doc.fields ? doc.fields : {};
  const items = (dec(f.items) || []).filter((i) => i && typeof i === 'object').map((i) => ({
    name: String(i.name || 'Unnamed cosmetic'),
    status: i.status === 'approved' ? 'approved' : 'active',
    version: Number.isFinite(i.version) ? i.version : 0,
    previewUrl: safeUrl(i.previewUrl),
    building: i.building === true,
  }));
  return { player: String(dec(f.player) || ''), items };
}

/** Plain words for one item's state, for the status chip. */
export function statusText(item) {
  if (item.status === 'approved') return 'Approved';
  return item.version === 0 ? 'Waiting for Claude' : 'Active';
}

/**
 * Slugs of the public preview pages that belong to a player, read from the /preview/ index page.
 * Preview folders are named <player>_<thing> (immijo_helmet), so a name finds its own pages.
 */
export function previewSlugsFor(indexHtml, key) {
  if (!key) return [];
  const slugs = [];
  for (const m of String(indexHtml).matchAll(/href="([a-z0-9_-]+)\/"/g)) {
    if (m[1].startsWith(`${key}_`) && !slugs.includes(m[1])) slugs.push(m[1]);
  }
  return slugs;
}

/** immijo_helmet -> "helmet": what a preview page is about, for its link text. */
export const previewTitle = (slug) => slug.slice(slug.indexOf('_') + 1).replace(/_/g, ' ');
