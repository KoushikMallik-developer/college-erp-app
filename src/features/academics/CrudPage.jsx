import { useState } from 'react';
import { addDoc, deleteDoc, limit, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { byId, list, openFilter } from '../../lib/data';
import { DATASETS } from '../../lib/backup';
import { Alert, Button, Input, Loading, Modal, Select, Table, useAction, useAsync, useForm, useConfirm } from '../../components/ui';

// config: { collection, singular, fields: [{ name, label, type?, ref?, options?, required?, hint? }], columns: [name...],
//   usedBy: [[collection, field]] - a record that any of these point at cannot be deleted,
//   copiedTo?: { collection, by, fields } - records holding their own copy of these fields, updated with this one,
//   onSaved?: (iid, id, data, today) - runs after an edit, for copies that need more than copiedTo }
export default function CrudPage({ config }) {
  const { iid, today, has } = useCtx();
  const [editing, setEditing] = useState(null);
  const action = useAction();
  const confirm = useConfirm();
  const refs = config.fields.filter((f) => f.ref);
  const { data, loading, error, reload } = useAsync(async () => {
    const [open, rows, ...lookups] = await Promise.all([
      refs.length ? openFilter(iid, today()) : null,
      list(query(tcol(iid, config.collection), orderBy(config.orderBy ?? 'name'))),
      ...refs.map((f) => list(tcol(iid, f.ref.collection))),
    ]);
    return { open, rows, lookups: Object.fromEntries(refs.map((f, i) => [f.name, byId(lookups[i])])), raw: lookups };
  }, [iid, config.collection]);

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;

  const show = (row, f) => {
    if (f.ref) return data.lookups[f.name][row[f.name]]?.[f.ref.label ?? 'name'] ?? '—';
    if (f.type === 'bool') return row[f.name] ? 'Yes' : 'No';
    return row[f.name] ?? '';
  };
  const colFields = config.fields.filter((f) => config.columns.includes(f.name));

  // shortcut: checked here, not in the rules, so a record linked in the same instant by another admin is missed.
  const remove = (r) => action.run(async () => {
    const found = await Promise.all(config.usedBy.map(async ([name, field]) =>
      (await list(query(tcol(iid, name), where(field, '==', r.id), limit(1)))).length ? name : null));
    // A switched-off feature is not named, but its records still block the delete.
    const users = [...new Set(found.filter(Boolean).map((used) => {
      const [, label, feature] = DATASETS.find(([name]) => name === used);
      return feature && !has(feature) ? 'other records' : label.toLowerCase();
    }))];
    if (users.length) {
      const instead = config.fields.some((f) => f.name === 'status') ? ' Make it inactive instead.' : '';
      throw new Error(`This ${config.singular} is used by ${users.join(', ')}, so it cannot be deleted.${instead}`);
    }
    await deleteDoc(tdoc(iid, config.collection, r.id));
    reload();
  });

  return (
    <>
      <Alert kind="error">{action.error}</Alert>
      <div className="row mb-3">
        <Button variant="primary" onClick={() => setEditing({})}>Add {config.singular}</Button>
      </div>
      <Table
        rows={data.rows}
        columns={colFields.map((f) => ({ key: f.name, label: f.label, text: (r) => show(r, f), render: (r) => show(r, f) }))}
        actions={(r) => (
          <>
            <Button small onClick={() => setEditing(r)}>Edit</Button>{' '}
            <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: `Delete this ${config.singular}?`, body: `${r.name ?? r.label} is removed for good.`, label: 'Delete' }, () => remove(r))}>Delete</Button>
          </>
        )}
      />
      {confirm.dialog}
      {editing && (
        <RecordForm
          config={config}
          record={editing}
          lookups={data.lookups}
          open={data.open}
          onClose={(saved) => { setEditing(null); if (saved) reload(); }}
        />
      )}
    </>
  );
}

function RecordForm({ config, record, lookups, open, onClose }) {
  const { iid, today } = useCtx();
  const initial = Object.fromEntries(config.fields.map((f) => [f.name, record[f.name] ?? f.default ?? '']));
  const { values, bind } = useForm(initial);
  const { busy, error, run } = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const data = {};
      for (const f of config.fields) {
        let v = values[f.name];
        if (f.type === 'number') v = Number(v);
        if (f.type === 'bool') v = v === true || v === 'true';
        data[f.name] = typeof v === 'string' ? v.trim() : v;
      }
      for (const f of config.fields.filter((x) => x.ref)) {
        // keep denormalised display fields in step with their source
        const src = lookups[f.name][data[f.name]];
        if (src && f.copy) for (const [to, from] of Object.entries(f.copy)) data[to] = src[from];
      }
      if (!record.id) await addDoc(tcol(iid, config.collection), { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      else {
        const batch = writeBatch(db);
        batch.update(tdoc(iid, config.collection, record.id), { ...data, updatedAt: serverTimestamp() });
        if (config.copiedTo) {
          const { collection, by, fields } = config.copiedTo;
          const copy = Object.fromEntries(fields.map((name) => [name, data[name]]));
          for (const d of await list(query(tcol(iid, collection), where(by, '==', record.id)))) {
            batch.update(tdoc(iid, collection, d.id), { ...copy, updatedAt: serverTimestamp() });
          }
        }
        await batch.commit();
        // On every save, not only on a change, so saving again repairs copies that are already stale.
        await config.onSaved?.(iid, record.id, data, today());
      }
      onClose(true);
    });
  };

  const options = (f) =>
    f.ref
      ? Object.values(lookups[f.name]).filter((d) => open(d) || d.id === record[f.name]).map((d) => ({ value: d.id, label: d[f.ref.label ?? 'name'] ?? d.id }))
      : f.options;

  return (
    <Modal title={`${record.id ? 'Edit' : 'Add'} ${config.singular}`} onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          {config.fields.map((f) =>
            f.ref || f.options || f.type === 'bool' ? (
              <Select
                key={f.name}
                label={f.label}
                required={f.required !== false}
                options={f.type === 'bool' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] : options(f)}
                value={f.type === 'bool' ? String(values[f.name]) : values[f.name]}
                onChange={bind(f.name).onChange}
                hint={f.hint}
              />
            ) : (
              <Input
                key={f.name}
                label={f.label}
                hint={f.hint}
                type={f.type ?? 'text'}
                required={f.required !== false}
                {...bind(f.name)}
              />
            ),
          )}
        </div>
        <div className="row mt-3">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
