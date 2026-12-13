import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const vercel = json('vercel.json');
const firebase = json('firebase.json').hosting;
const policy = (headers) => headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;

it('both hosts send one security policy, and it allows the theme script in index.html', () => {
  expect(policy(firebase.headers)).toBe(policy(vercel.headers));
  // Git may check the page out with CRLF on Windows; the hosts build it with LF.
  const html = readFileSync('index.html', 'utf8').replace(/\r\n/g, '\n');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  expect(scripts.length).toBeGreaterThan(0);
  for (const [, code] of scripts) {
    expect(policy(vercel.headers)).toContain(`'sha256-${createHash('sha256').update(code).digest('base64')}'`);
  }
});

it('a missing built file is not answered with the app page', () => {
  const rewritten = new RegExp(`^${vercel.rewrites[0].source}$`);
  expect(rewritten.test('/students')).toBe(true);
  expect(rewritten.test('/assets/gone.js')).toBe(false);
  expect(firebase.rewrites[0].source).toBe('!/assets/**');
});
