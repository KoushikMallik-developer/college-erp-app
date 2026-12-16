import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DATASETS, NOT_BACKED_UP } from '../src/lib/backup';

it('the backup lists every college collection the security rules know', () => {
  const rules = readFileSync('firestore.rules', 'utf8');
  const inCollege = rules.slice(rules.indexOf('match /institutions/{iid}'));
  const named = [...inCollege.matchAll(/^      match \/(\w+)\//gm)].map((m) => m[1]);
  const shared = [...inCollege.match(/allow read: if refCol in \[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  const listed = DATASETS.map(([name]) => name);
  expect([...new Set([...named, ...shared])].filter((c) => !listed.includes(c) && !NOT_BACKED_UP.includes(c))).toEqual([]);
});
