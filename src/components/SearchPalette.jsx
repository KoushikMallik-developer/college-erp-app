import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search as SearchGlyph } from 'lucide-react';
import { limit, query, where } from 'firebase/firestore';
import { useCtx } from '../app/AuthProvider';
import { tcol, isAdminRole } from '../lib/tenant';
import { enrollmentKey } from '../lib/calc';
import { list } from '../lib/data';
import { Button, Input, Modal, linkList } from './ui';

const END = '';
const upperFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Prefix searches. Firestore compares exactly, so a name is tried as typed and with a capital first letter,
// and the enrollment key with the text turned into a key. Five results are shown per kind.
// Inactive people are left out unless `all` (fees: someone who left may still owe).
// Firestore only matches the start of a value, so a surname or a middle word needs every person read once.
// That full read happens only when the start-of-name search finds no student (or fewer than five staff), and is remembered for 10 minutes.
// While it is remembered it is used for every search, so a surname still finds people when other names start with it.
// shortcut: all students and faculty are read for such a search; needs a search index when a college has a few thousand people.
const read = new Map();
const remembered = (iid, name) => { const hit = read.get(`${iid}/${name}`); return !!hit && Date.now() - hit.at < 10 * 60_000; };
function everyone(iid, name) {
  const key = `${iid}/${name}`;
  let hit = read.get(key);
  if (!remembered(iid, name)) {
    hit = { at: Date.now(), rows: list(tcol(iid, name)) };
    read.set(key, hit);
    hit.rows.catch(() => read.delete(key));
  }
  return hit.rows;
}

export async function searchPeople(iid, text, all = false) {
  const q = text.trim();
  // shortcut: inactive people are dropped after the read, so an active match behind 20 inactive ones is missed; query by status (needs indexes) if that happens.
  const byPrefix = (col, field, prefix) =>
    list(query(tcol(iid, col), where(field, '>=', prefix), where(field, '<=', prefix + END), limit(all ? 5 : 20)));
  const variants = [...new Set([q, upperFirst(q)])];
  const within = (rows) => rows.filter((r) => r.name?.toLowerCase().includes(q.toLowerCase()));
  // The prefix searches stay: they find someone added in the last few minutes.
  const [studentsByName, studentsByNumber, faculty] = await Promise.all([
    Promise.all(variants.map((v) => byPrefix('students', 'name', v))),
    byPrefix('students', 'enrollmentKey', enrollmentKey(q)),
    Promise.all(variants.map((v) => byPrefix('faculty', 'name', v))),
  ]);
  // Fresh rows come first and win: the remembered copy may still have an old name or status.
  const unique = (rows) => {
    const seen = new Map();
    for (const r of rows.flat()) if (!seen.has(r.id)) seen.set(r.id, r);
    return [...seen.values()].filter((r) => all || r.status !== 'INACTIVE').slice(0, 5);
  };
  const startsStudents = unique([...studentsByName, studentsByNumber]), startsFaculty = unique(faculty);
  const [students, staff] = await Promise.all([
    startsStudents.length === 0 || remembered(iid, 'students') ? everyone(iid, 'students').then(within) : [],
    startsFaculty.length < 5 ? everyone(iid, 'faculty').then(within) : [],
  ]);
  return {
    students: unique([...studentsByName, studentsByNumber, students]),
    faculty: unique([...faculty, staff]),
  };
}

export default function SearchPalette({ pages }) {
  const { iid, role } = useCtx();
  const [open, setOpen] = useState(false);
  const admin = isAdminRole(role);

  useEffect(() => {
    const onKey = (e) => {
      if (document.querySelector('[role=dialog]')) return; // two dialogs would close on one Escape
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button type="button" className="inline-flex min-h-10 min-w-[190px] cursor-pointer items-center gap-[9px] rounded-sm border border-field bg-card px-3 text-[12.5px] text-muted hover:border-brand hover:text-ink phone:min-w-0" onClick={() => setOpen(true)} aria-label="Search" aria-keyshortcuts="Control+K">
        <SearchGlyph size={18} />
        <span className="phone:hidden">Search</span>
        <kbd className="ml-auto rounded-[5px] border border-line px-1.5 py-px font-mono text-[11px] font-medium phone:hidden" aria-hidden="true">Ctrl K</kbd>
      </button>
      {open && <Palette iid={iid} admin={admin} pages={pages} onClose={() => setOpen(false)} />}
    </>
  );
}

function Palette({ iid, admin, pages, onClose }) {
  const [text, setText] = useState('');
  const [people, setPeople] = useState({ students: [], faculty: [] });
  const [state, setState] = useState('idle'); // idle | loading | error

  useEffect(() => {
    const q = text.trim();
    if (!admin || q.length < 2) { setPeople({ students: [], faculty: [] }); setState('idle'); return undefined; }
    let live = true;
    setState('loading');
    const t = setTimeout(() => {
      searchPeople(iid, q).then(
        (found) => { if (live) { setPeople(found); setState('idle'); } },
        () => { if (live) setState('error'); },
      );
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [text, iid, admin]);

  const needle = text.trim().toLowerCase();
  const matchingPages = pages.filter(([, label]) => !needle || label.toLowerCase().includes(needle));
  const nothing = needle.length >= 2 && state === 'idle' && !matchingPages.length && !people.students.length && !people.faculty.length;

  return (
    <Modal title="Search" onClose={onClose}>
      <Input label={admin ? 'Pages, students and faculty' : 'Pages'} value={text} onChange={setText} data-autofocus
        hint={admin ? 'Type a name, or an enrollment number from the start' : undefined} />
      {matchingPages.length > 0 && (
        <>
          <h3 className="mt-4 mb-1.5 text-[11px] font-bold tracking-[1.5px] text-muted uppercase">Pages</h3>
          <ul className={linkList}>{matchingPages.map(([to, label]) => <li key={to}><Link to={to} onClick={onClose}>{label}</Link></li>)}</ul>
        </>
      )}
      {people.students.length > 0 && (
        <>
          <h3 className="mt-4 mb-1.5 text-[11px] font-bold tracking-[1.5px] text-muted uppercase">Students</h3>
          <ul className={linkList}>{people.students.map((s) => (
            <li key={s.id}><Link to={`/students/${s.id}`} onClick={onClose}>{s.name} <span className="muted">{s.enrollmentNumber}</span></Link></li>
          ))}</ul>
        </>
      )}
      {people.faculty.length > 0 && (
        <>
          <h3 className="mt-4 mb-1.5 text-[11px] font-bold tracking-[1.5px] text-muted uppercase">Faculty</h3>
          <ul className={linkList}>{people.faculty.map((f) => (
            <li key={f.id}><Link to={`/faculty/${f.id}`} onClick={onClose}>{f.name} <span className="muted">{f.designation}</span></Link></li>
          ))}</ul>
        </>
      )}
      {state === 'loading' && <p className="muted" role="status">Searching…</p>}
      {state === 'error' && <p className="muted" role="alert">The search failed. Try again.</p>}
      {nothing && <p className="muted" role="status">Nothing found for “{text.trim()}”.</p>}
      <div className="modal-actions"><Button onClick={onClose}>Close</Button></div>
    </Modal>
  );
}
