// Puts the real app code on top of the fake Firebase SDK and gives tests a few ways to use a screen.
// Import this BEFORE anything from src, so the mocks are in place.
import { afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import * as fakeDb from './firestore.js';
import * as fakeAuth from './auth.js';
import * as college from './college.js';

vi.mock('@firebase/firestore', () => import('./firestore.js'));
vi.mock('firebase/auth', () => import('./auth.js'));
vi.mock('firebase/app', () => ({ initializeApp: (config, name) => ({ name }) }));
vi.mock('firebase/app-check', () => ({ initializeAppCheck: vi.fn(() => ({})), ReCaptchaV3Provider: class {} }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
if (typeof window !== 'undefined') {
  window.matchMedia ??= (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
  window.scrollTo = () => {};
}

// Declared here, not re-exported: vite's test transform cannot re-export an import.
export const db = fakeDb;
export const auth = fakeAuth;
export const IID = college.IID;
export const TODAY = college.TODAY;
export const h = React.createElement;
export const act = React.act;
const { demoCollege } = college;

let root = null;
let host = null;

export function setup() {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T10:00:00Z`) });
    db.reset();
    auth.resetAuth();
    localStorage?.clear?.();
    sessionStorage?.clear?.();
    db.seed(demoCollege());
  });
  afterEach(async () => {
    await unmount();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });
}

export const settle = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
// Lists that search on the server wait for a pause in the typing.
export const afterTyping = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 320)); }); await settle(); };
export async function unmount() {
  if (root) await act(async () => root.unmount());
  root = null;
}

// Renders `element` for a signed-in seeded user (or nobody), at `path`, inside the real providers.
export async function show(element, { as = 'admin', path = '/', route, gate = true } = {}) {
  const { MemoryRouter, Routes, Route, useLocation } = await import('react-router-dom');
  const { AuthProvider, useCtx } = await import('../../src/app/AuthProvider.jsx');
  const { ToastProvider } = await import('../../src/components/ui.jsx');
  if (as) auth.signInAs(as);
  const where = { current: path };
  const Spy = () => { const l = useLocation(); where.current = l.pathname + l.search; return null; };
  const Gate = ({ children }) => { const { loading, verifying, profile } = useCtx(); return gate && (loading || verifying || (as && !profile)) ? null : children; };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const page = route ? h(Routes, null, h(Route, { path: route, element }), h(Route, { path: '*', element: null })) : element;
  await act(async () => root.render(
    h(MemoryRouter, { initialEntries: [path], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
      h(ToastProvider, null, h(AuthProvider, null, h(Spy), h(Gate, null, page))))));
  await settle();
  return { where };
}

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
export const text = () => clean(document.body.textContent);
const matches = (content, wanted) => (wanted instanceof RegExp ? wanted.test(content) : content === wanted);
const scope = (within) => within ?? document.querySelector('[role=dialog]') ?? document.body;

export const dialog = () => document.querySelector('[role=dialog]');
export const all = (selector, within) => [...(within ?? document.body).querySelectorAll(selector)];
export function buttons(name, within) {
  return all('button, a', scope(within)).filter((b) => matches(clean(b.getAttribute('aria-label') ?? b.textContent), name) || matches(clean(b.textContent), name));
}
export function button(name, within) {
  const found = buttons(name, within)[0];
  if (!found) throw new Error(`No button "${name}" in: ${clean(scope(within).textContent).slice(0, 600)}`);
  return found;
}
export async function click(target, within) {
  const el = target instanceof Element ? target : button(target, within);
  await act(async () => { el.click(); });
  await settle();
}
// The control of a <Field>, or anything with that aria-label.
export function field(label, within) {
  const box = scope(within);
  const found = all('label', box).find((l) => matches(clean(l.querySelector('span')?.textContent ?? l.textContent), label))?.querySelector('input, select, textarea')
    ?? all('input, select, textarea', box).find((e) => matches(e.getAttribute('aria-label') ?? '', label));
  if (!found) throw new Error(`No field "${label}" in: ${clean(box.textContent).slice(0, 600)}`);
  return found;
}
export const options = (label, within) => [...field(label, within).options].map((o) => o.textContent);
export async function fill(label, value, within) {
  const el = label instanceof Element ? label : field(label, within);
  await act(async () => {
    if (el.tagName === 'SELECT') {
      const option = [...el.options].find((o) => o.value === value || matches(o.textContent, value));
      if (!option) throw new Error(`No option "${value}" in ${[...el.options].map((o) => o.textContent).join(' | ')}`);
      value = option.value;
    }
    if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== value) el.click(); return; }
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  await settle();
}
// Submits the form around a field or button the way pressing its submit button does, after the browser's own checks.
export async function submit(within) {
  const form = scope(within).querySelector('form');
  if (!form.checkValidity()) throw new Error(`The form is not valid: ${all(':invalid', form).map((e) => e.closest('label')?.textContent ?? e.name).join(', ')}`);
  await act(async () => { form.requestSubmit(); });
  await settle();
}
export async function pickFile(input, file) {
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new window.Event('change', { bubbles: true })); });
  await settle();
}
export const fileOf = (content, name, type = 'text/csv') => {
  const file = new window.File([content], name, { type });
  file.text ??= async () => content;
  file.arrayBuffer ??= async () => new TextEncoder().encode(content).buffer;
  return file;
};
// The table row (or list item) that holds this text.
export function row(wanted) {
  const found = all('tbody tr, li').find((r) => clean(r.textContent).includes(wanted));
  if (!found) throw new Error(`No row "${wanted}" in: ${text().slice(0, 600)}`);
  return found;
}
export const rows = () => all('tbody tr').map((r) => clean(r.textContent));
