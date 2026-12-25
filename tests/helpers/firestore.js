// An in-memory stand-in for the Firestore SDK, for screen tests. It keeps documents by path and understands the
// queries the app uses. It does NOT apply security rules (tests/rules does that) or know about indexes.

const data = new Map();
const listeners = new Set();
const faults = [];
export const reads = []; // the path of every document a list read returned
export const log = []; // every write that happened: { op, path, data }
let auto = 0;

export class Timestamp {
  constructor(ms) { this.ms = ms; this.seconds = Math.floor(ms / 1000); this.nanoseconds = 0; }
  static now() { return new Timestamp(Date.now()); }
  static fromDate(d) { return new Timestamp(d.getTime()); }
  static fromMillis(ms) { return new Timestamp(ms); }
  toDate() { return new Date(this.ms); }
  toMillis() { return this.ms; }
}
export class Bytes {
  constructor(u8) { this.u8 = u8; }
  static fromUint8Array(u8) { return new Bytes(u8); }
  toUint8Array() { return this.u8; }
}

const SERVER_TIME = Symbol('serverTimestamp'), DELETE = Symbol('deleteField');
export const serverTimestamp = () => SERVER_TIME;
export const deleteField = () => DELETE;
export const increment = (n) => ({ __inc: n });

const clone = (v) => {
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)]));
  return v;
};
const resolve = (value, old) => {
  if (value === SERVER_TIME) return Timestamp.now();
  if (value?.__inc !== undefined) return (old ?? 0) + value.__inc;
  return clone(value);
};
const plain = (v) => v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype && v.__inc === undefined;
function merge(target, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === DELETE) delete target[k];
    else if (plain(v)) target[k] = merge(plain(target[k]) ? { ...target[k] } : {}, v);
    else target[k] = resolve(v, target[k]);
  }
  return target;
}

export const error = (code, message = code) => Object.assign(new Error(message), { code });
// failOn({ op: 'get'|'list'|'set'|'update'|'delete'|'count'|'listen', path: /regex/, code, times })
export const failOn = (fault) => faults.push({ times: Infinity, code: 'permission-denied', path: /./, ...fault });
function check(op, path) {
  const f = faults.find((x) => (!x.op || x.op === op) && x.path.test(path) && x.times > 0);
  if (f) { f.times -= 1; throw error(f.code, f.message); }
}

export function reset() { data.clear(); listeners.clear(); faults.length = 0; log.length = 0; reads.length = 0; auto = 0; }
export const seed = (docs) => Object.entries(docs).forEach(([path, value]) => data.set(path, clone(value)));
export const read = (path) => data.get(path);
export const paths = (prefix = '') => [...data.keys()].filter((p) => p.startsWith(prefix)).sort();
export const under = (collectionPath) => childrenOf(collectionPath).map((p) => ({ id: p.split('/').pop(), ...data.get(p) }));

const join = (parts) => parts.filter(Boolean).join('/');
const ref = (path) => ({ type: 'document', path, id: path.split('/').pop() });
const col = (path) => ({ type: 'collection', path, id: path.split('/').pop() });
export const getFirestore = () => ({ type: 'db', path: '' });
export const connectFirestoreEmulator = () => {};
export const collection = (parent, ...segments) => col(join([parent.path, ...segments]));
export function doc(parent, ...segments) {
  if (parent.type === 'collection' && !segments.length) return ref(`${parent.path}/auto${++auto}`);
  return ref(join([parent.path, ...segments]));
}

export const documentId = () => '__name__';
export const where = (field, op, value) => {
  if (op === 'in' && (!value.length || value.length > 30)) throw error('invalid-argument', "'in' takes 1 to 30 values"); // as real Firestore does
  return { kind: 'where', field, op, value };
};
export const orderBy = (field, dir = 'asc') => ({ kind: 'orderBy', field, dir });
export const limit = (n) => ({ kind: 'limit', n });
export const startAfter = (snapshot) => ({ kind: 'startAfter', snapshot });
export const query = (source, ...constraints) => ({ type: 'query', path: source.path, constraints: [...(source.constraints ?? []), ...constraints] });

const childrenOf = (collectionPath) => {
  const depth = collectionPath.split('/').length + 1;
  return [...data.keys()].filter((p) => p.startsWith(`${collectionPath}/`) && p.split('/').length === depth).sort();
};
const field = (d, name) => name.split('.').reduce((v, k) => v?.[k], d);
const key = (v) => (v instanceof Timestamp ? v.ms : v instanceof Date ? v.getTime() : v);
const compare = (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
const TESTS = {
  '==': (a, b) => key(a) === key(b),
  '!=': (a, b) => a !== undefined && key(a) !== key(b),
  in: (a, b) => b.includes(a),
  'array-contains': (a, b) => Array.isArray(a) && a.includes(b),
  '>': (a, b) => a !== undefined && a !== null && compare(a, b) > 0,
  '>=': (a, b) => a !== undefined && a !== null && compare(a, b) >= 0,
  '<': (a, b) => a !== undefined && a !== null && compare(a, b) < 0,
  '<=': (a, b) => a !== undefined && a !== null && compare(a, b) <= 0,
};
function run(q) {
  const parts = q.constraints ?? [];
  let rows = childrenOf(q.path).map((path) => ({ path, d: data.get(path) }));
  for (const c of parts.filter((x) => x.kind === 'where')) rows = rows.filter((r) => TESTS[c.op](c.field === '__name__' ? r.path.split('/').pop() : field(r.d, c.field), c.value));
  const orders = parts.filter((x) => x.kind === 'orderBy');
  for (const o of orders) rows = rows.filter((r) => field(r.d, o.field) !== undefined);
  if (orders.length) {
    rows.sort((a, b) => {
      for (const o of orders) {
        const n = compare(field(a.d, o.field), field(b.d, o.field));
        if (n) return o.dir === 'desc' ? -n : n;
      }
      return a.path < b.path ? -1 : 1;
    });
  }
  const after = parts.find((x) => x.kind === 'startAfter');
  if (after) rows = rows.slice(rows.findIndex((r) => r.path === after.snapshot.ref.path) + 1);
  const cap = [...parts].reverse().find((x) => x.kind === 'limit');
  return cap ? rows.slice(0, cap.n) : rows;
}

const snapshot = (path) => {
  const value = data.has(path) ? clone(data.get(path)) : undefined;
  return { id: path.split('/').pop(), ref: ref(path), exists: () => value !== undefined, data: () => value };
};
export async function getDoc(r) { check('get', r.path); return snapshot(r.path); }
export async function getDocs(q) {
  check('list', q.path);
  const docs = run(q).map((r) => snapshot(r.path));
  reads.push(...docs.map((d) => d.ref.path));
  return { docs, size: docs.length, empty: !docs.length, forEach: (f) => docs.forEach(f) };
}
export async function getCountFromServer(q) {
  check('count', q.path);
  const count = run(q).length;
  return { data: () => ({ count }) };
}
export const sum = (name) => ({ sum: name });
export const count = () => ({ count: true });
export async function getAggregateFromServer(q, spec) {
  check('count', q.path);
  const rows = run(q);
  const out = Object.fromEntries(Object.entries(spec).map(([k, a]) => [k, a.count ? rows.length : rows.reduce((n, r) => n + (Number(field(r.d, a.sum)) || 0), 0)]));
  return { data: () => out };
}

function notify(path) {
  for (const l of listeners) if (l.path === path) l.next(snapshot(path));
}
function apply({ op, path, value, options }) {
  if (op === 'delete') data.delete(path);
  else if (op === 'set') data.set(path, merge(options?.merge ? { ...(data.get(path) ?? {}) } : {}, value));
  else {
    const next = clone(data.get(path));
    for (const [k, v] of Object.entries(value)) {
      const keys = k.split('.');
      const last = keys.pop();
      const at = keys.reduce((o, part) => (o[part] ??= {}), next);
      if (v === DELETE) delete at[last]; else at[last] = resolve(v, at[last]);
    }
    data.set(path, next);
  }
  log.push({ op, path, data: data.get(path) });
  notify(path);
}
// All writes of one batch happen together or not at all.
function commit(writes) {
  for (const w of writes) {
    check(w.op, w.path);
    if (w.op === 'update' && !data.has(w.path) && !writes.some((x) => x.op === 'set' && x.path === w.path)) throw error('not-found', `No document to update: ${w.path}`);
  }
  writes.forEach(apply);
}

export async function setDoc(r, value, options) { commit([{ op: 'set', path: r.path, value, options }]); }
export async function addDoc(c, value) { const r = doc(c); commit([{ op: 'set', path: r.path, value }]); return r; }
export async function updateDoc(r, value) { commit([{ op: 'update', path: r.path, value }]); }
export async function deleteDoc(r) { commit([{ op: 'delete', path: r.path }]); }
const recorder = () => {
  const writes = [];
  return {
    writes,
    set(r, value, options) { writes.push({ op: 'set', path: r.path, value, options }); return this; },
    update(r, value) { writes.push({ op: 'update', path: r.path, value }); return this; },
    delete(r) { writes.push({ op: 'delete', path: r.path }); return this; },
  };
};
export function writeBatch() {
  const batch = recorder();
  return { set: batch.set, update: batch.update, delete: batch.delete, commit: async () => commit(batch.writes) };
}
export async function runTransaction(db, body) {
  const tx = recorder();
  tx.get = async (r) => { check('get', r.path); return snapshot(r.path); };
  const result = await body(tx);
  commit(tx.writes);
  return result;
}
export function onSnapshot(r, next, onError) {
  try { check('listen', r.path); } catch (e) { onError?.(e); return () => {}; }
  const l = { path: r.path, next };
  listeners.add(l);
  next(snapshot(r.path));
  return () => listeners.delete(l);
}
