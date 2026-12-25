import { useCallback, useEffect, useRef, useState } from 'react';
import { useLive } from './liveContext';
import { getDocs, limit, query, startAfter } from 'firebase/firestore';

export const PAGE = 15;

// Cursor pagination. build() returns the base query (filters + stable ordering).
// enrich(rows), when given, adds fields (such as current names) to each page as it is fetched.
// size: how many rows one read brings.
export function usePaged(build, deps, enrich, size = PAGE) {
  const [state, setState] = useState({ rows: [], last: null, more: false, loading: true, error: null });

  const latest = useRef(0); // only the newest first-page request may replace what is on screen
  const fetchPage = useCallback(async (after) => {
    const base = build();
    const snap = await getDocs(after ? query(base, startAfter(after), limit(size)) : query(base, limit(size)));
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return { rows: enrich ? await enrich(rows) : rows, last: snap.docs.at(-1) ?? null, more: snap.size === size };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const first = useCallback(() => {
    const n = ++latest.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetchPage(null).then(
      (p) => n === latest.current && setState({ ...p, loading: false, error: null }),
      (error) => n === latest.current && setState({ rows: [], last: null, more: false, loading: false, error }),
    );
  }, [fetchPage]);

  // The first list loads at once. A changed filter waits for a pause in the typing: each letter would cost a page of reads.
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) { opened.current = true; first(); return undefined; }
    latest.current += 1; // an answer for the old filter is no longer wanted
    setState((s) => ({ ...s, loading: true }));
    const wait = setTimeout(first, 300);
    return () => clearTimeout(wait);
  }, [first]);

  const live = useLive();
  const count = useRef(0);
  count.current = state.rows.length;
  useEffect(() => {
    if (!live || count.current > size) return;
    const n = ++latest.current;
    // Skip if the user loaded more pages (or changed the list) while this was running.
    fetchPage(null).then((p) => n === latest.current && count.current <= size && setState({ ...p, loading: false, error: null }), () => {});
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async () => {
    const p = await fetchPage(state.last);
    // Only if the list still ends where this part starts: the filter may have changed meanwhile.
    setState((s) => (s.last === state.last ? { ...s, rows: [...s.rows, ...p.rows], last: p.last ?? s.last, more: p.more } : s));
  };
  return { ...state, reload: first, loadMore };
}
