// @vitest-environment jsdom
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const spy = vi.hoisted(() => ({ erase: vi.fn(async () => {}), commit: vi.fn() }));
vi.mock('firebase/firestore', () => ({ doc: (...a) => a.join('/'), serverTimestamp: () => 'now', writeBatch: () => ({ update: vi.fn(), commit: spy.commit }) }));
vi.mock('../src/lib/firebase', () => ({ db: {} }));
vi.mock('../src/lib/audit', () => ({ platformAudit: () => 'a1' }));
vi.mock('../src/lib/data', () => ({}));
vi.mock('../src/lib/erase', () => ({ eraseCollege: spy.erase }));
vi.mock('../src/app/AuthProvider', () => ({ useCtx: () => ({ uid: 'u' }) }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('nothing is deleted until the college code is typed', async () => {
  const { DeleteCollege } = await import('../src/features/platform/Colleges.jsx');
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(() => root.render(h(DeleteCollege, { c: { id: 'demo', name: 'Demo' }, onClose: () => {} })));
  const send = async (text) => {
    const input = document.querySelector('input');
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  };
  await send('dem');
  expect(spy.commit).not.toHaveBeenCalled();
  expect(spy.erase).not.toHaveBeenCalled();
  await send(' DEMO ');
  expect(spy.erase).toHaveBeenCalledWith('demo', expect.anything());
  await act(() => root.unmount());
});
