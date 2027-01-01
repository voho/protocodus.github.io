// List what changed since the last news, by Prague day, for writing news/.
// The repositories are checkouts beside this one; fetch them first (docs/news.md).
//   node scripts/news-changes.mjs          every finished day after `through`
//   node scripts/news-changes.mjs --done   record that those days are written
// A commit pushed late, with a date the news has already covered, is listed under "late".
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const stateFile = new URL('../docs/news-state.json', import.meta.url);
const state = JSON.parse(readFileSync(stateFile, 'utf8'));
const checkouts = fileURLToPath(new URL('../../', import.meta.url));
const git = (repo, ...args) => execFileSync('git', ['-C', checkouts + repo, ...args],
  { encoding: 'utf8', env: { ...process.env, TZ: 'Europe/Prague' }, maxBuffer: 1 << 28 }).trim();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(new Date());

if (process.argv.includes('--done')) {
  const yesterday = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
  const repos = Object.fromEntries(Object.keys(state.repos).map(repo => [repo, git(repo, 'rev-parse', 'origin/main')]));
  writeFileSync(stateFile, JSON.stringify({ through: yesterday, repos }, null, 2) + '\n');
  console.log(`News is written through ${yesterday}.`);
} else {
  const days = new Map();
  for (const [repo, last] of Object.entries(state.repos)) {
    const known = new Set(git(repo, 'rev-list', last).split('\n').filter(Boolean));
    for (const line of git(repo, 'log', 'origin/main', '--no-merges', '--reverse', '--date=format-local:%Y-%m-%d', '--format=%H %cd %h %s').split('\n')) {
      if (!line) continue;
      const [hash, date, ...rest] = line.split(' ');
      if (!hash || !date || date >= today || (date <= state.through && known.has(hash))) continue;
      const day = date <= state.through ? 'late' : date;
      days.set(day, [...days.get(day) || [], `${repo} ${rest.join(' ')}`]);
    }
  }
  console.log(`News is written through ${state.through}.`);
  for (const day of [...days.keys()].sort()) console.log(`\n${day}\n${days.get(day).join('\n')}`);
}
