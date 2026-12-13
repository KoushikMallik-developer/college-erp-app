import { expect, it } from 'vitest';
import { featureOn } from '../src/lib/features';

it('hides a switched-off feature whatever the case of its address', () => {
  expect(featureOn(['library'], 'library')).toBe(false);
  expect(featureOn(['library'], 'Library')).toBe(false);
  expect(featureOn(['library'], 'Librar%59')).toBe(false); // %59 is Y
  expect(featureOn(['library'], 'fees')).toBe(true);
  expect(featureOn(undefined, 'library')).toBe(true); // no list: everything is on
});

it('a list that belongs to no feature stays on when others are switched off', () => {
  expect(featureOn(['library'], undefined)).toBe(true); // Settings asks this for the backup lists
});
