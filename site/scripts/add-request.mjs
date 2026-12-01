// Appends a player request to site/requests/requests.json (not site/data, which is gitignored generated map data) and keeps it newest first.
// Usage: node site/scripts/add-request.mjs "<who>" "<what>" [done|building|queued] [kind] [YYYY-MM-DD]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../requests/requests.json', import.meta.url));
const STATUSES = ['done', 'building', 'queued'];

export function addRequest(list, { who, what, status = 'queued', kind = 'Other', date }) {
  if (!who || !what) throw new Error('who and what are required');
  if (!STATUSES.includes(status)) throw new Error(`status must be one of ${STATUSES.join(', ')}`);
  const day = date || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('date must be YYYY-MM-DD');
  // Array.sort is stable, so same-day entries keep their insertion order; the new one goes first on its day.
  return [{ who, what, date: day, status, kind }, ...list].sort((a, b) => b.date.localeCompare(a.date));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [who, what, status, kind, date] = process.argv.slice(2);
  try {
    const next = addRequest(JSON.parse(readFileSync(file, 'utf8')), { who, what, status, kind, date });
    // One entry per line keeps diffs reviewable.
    writeFileSync(file, `[\n${next.map((r) => `  ${JSON.stringify(r).replace(/"(\w+)":/g, '"$1": ').replace(/,"/g, ', "')}`).join(',\n')}\n]\n`);
    console.log(`Added: ${who} - ${what}`);
  } catch (e) {
    console.error(e.message);
    console.error('Usage: node site/scripts/add-request.mjs "<who>" "<what>" [done|building|queued] [kind] [YYYY-MM-DD]');
    process.exit(1);
  }
}
