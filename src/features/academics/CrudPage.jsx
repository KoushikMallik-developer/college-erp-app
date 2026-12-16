import { useState } from 'react';
import { deleteField, doc, limit, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { underParent } from '../../lib/calc';
import { byId, list, openFilter } from '../../lib/data';
import { DATASETS } from '../../lib/backup';
import { Alert, Badge, Button, Input, Loading, Modal, Select, SearchBox, Switch, Table, hasText, useAction, useAsync, useForm, useConfirm } from '../../components/ui';

// config: { collection, singular, fields: [{ name, label, type?, ref?, options?, required?, hint? }], columns: [name...],
//   usedBy: [[collection, field]] - a record that any of these point at cannot be deleted,
//   copiedTo?: { collection, by, fields } - records holding their own copy of these fields, updated with this one,
//   onSaved?: (iid, id, data, today, isNew) - runs after a save, for copies that need more than copiedTo,
//   unique?: [field] - another record cannot hold the same value (capitals ignored); scope?: field - only among records sharing that field's value,
//   drop?: [field] - old fields removed from the record when it is saved,
//   field.within - a ref field whose choices are limited to the records pointing at the value chosen in this other field,
//   check?: (data, lookups) - returns a message when the values do not make sense together; field.min is the lowest number }
export default function CrudPage({ config }) {
  const { iid, uid, today, has } = useCtx();
  const [editing, setEditing] = useState(null);
  const [showOld, setShowOld] = useState(false);
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({}); // ref field -> chosen id
  const action = useAction();
  const confirm = useConfirm();
  const refs = config.fields.filter((f) => f.ref);
  const { data, loading, error, reload } = useAsync(async () => {
    const [open, rows, ...lookups] = await Promise.all([
      refs.length ? openFilter(iid) : null,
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
  const hasStatus = config.fields.some((f) => f.name === 'status');
  // Retired records stay out of the way, as in every dropdown; the box brings them back.
  const colFields = config.fields.filter((f) => config.columns.includes(f.name));
  const refFields = config.fields.filter((f) => f.ref);
  const rows = (hasStatus && !showOld ? data.rows.filter((r) => r.status !== 'INACTIVE') : data.rows)
    .filter((r) => refFields.every((f) => !filters[f.name] || r[f.name] === filters[f.name]))
    .filter((r) => hasText(q, ...colFields.map((f) => show(r, f))));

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
      // An already inactive record is hidden everywhere, so tell the admin what still holds it instead of asking again.
      const instead = !hasStatus ? '' : r.status === 'INACTIVE'
        ? ` It is already inactive and hidden from new records. To delete it, first delete or move its ${users.join(', ')}.`
        : ' Make it inactive instead.';
      // An ended assignment still holds its subject or section, which is not obvious from "used by".
      const how = found.includes('teachingAssignments') ? ' Ended teaching assignments count too: end and delete them under Teaching assignments.' : '';
      throw new Error(`This ${config.singular} is used by ${users.join(', ')}, so it cannot be deleted.${instead}${how}`);
    }
    const batch = writeBatch(db);
    audit(batch, { iid, uid }, `${config.singular.toUpperCase().replaceAll(' ', '_')}_DELETED`, config.collection, r.id, { name: r.name ?? r.label });
    batch.delete(tdoc(iid, config.collection, r.id));
    await batch.commit();
    reload();
  });

  return (
    <>
      <Alert kind="error">{action.error}</Alert>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => setEditing({})}>Add {config.singular}</Button>
        {refFields.map((f) => (
          <select key={f.name} className="w-auto" aria-label={`Filter by ${f.label.toLowerCase()}`} value={filters[f.name] ?? ''} onChange={(e) => setFilters((s) => ({ ...s, [f.name]: e.target.value, ...Object.fromEntries(refFields.filter((x) => x.within === f.name).map((x) => [x.name, ''])) }))}>
            <option value="">All {f.label.toLowerCase()}s</option>
            {Object.values(data.lookups[f.name]).filter((o) => !f.within || underParent(o, f.within, filters[f.within])).sort((x, y) => String(x[f.ref.label ?? 'name']).localeCompare(String(y[f.ref.label ?? 'name']))).map((o) => <option key={o.id} value={o.id}>{o[f.ref.label ?? 'name']}</option>)}
          </select>
        ))}
        {hasStatus && <Switch label="Show inactive" checked={showOld} onChange={setShowOld} />}
        <SearchBox value={q} onChange={setQ} />
      </div>
      <Table
        filter={false}
        rows={rows}
        empty={q.trim() || Object.values(filters).some(Boolean) ? 'Nothing matches your search or filters.' : `No ${config.singular} to show.`}
        columns={colFields.map((f) => ({ key: f.name, label: f.label, text: (r) => show(r, f), render: (r) => (f.name === 'status' && r.status ? <Badge kind={r.status === 'ACTIVE' ? 'ok' : 'bad'}>{r.status}</Badge> : show(r, f)) }))}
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
          rows={data.rows}
          lookups={data.lookups}
          open={data.open}
          onClose={(saved) => { setEditing(null); if (saved) reload(); }}
        />
      )}
    </>
  );
}

function RecordForm({ config, record, rows, lookups, open, onClose }) {
  const { iid, uid, today } = useCtx();
  const initial = Object.fromEntries(config.fields.map((f) => [f.name, record[f.name] ?? f.default ?? '']));
  const { values, bind, set } = useForm(initial);
  const { busy, error, run } = useAction();
  // Choosing a parent empties the fields that depend on it, so a stale child is never saved.
  const pick = (f) => (v) => set((s) => ({ ...s, [f.name]: v, ...Object.fromEntries(config.fields.filter((x) => x.within === f.name).map((x) => [x.name, ''])) }));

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
        if (src && f.copy) for (const [to, from] of Object.entries(f.copy)) if (src[from] !== undefined) data[to] = src[from]; // an older record may lack the field; the database refuses undefined
      }
      // The browser's own min can be edited away, so it is checked again here.
      const low = config.fields.find((f) => f.type === 'number' && f.min !== undefined && !(data[f.name] >= f.min));
      if (low) throw new Error(`${low.label} cannot be less than ${low.min}.`);
      for (const name of config.unique ?? []) {
        const same = rows.find((r) => r.id !== record.id && (!config.scope || underParent(r, config.scope, data[config.scope])) && String(r[name] ?? '').toLowerCase() === String(data[name]).toLowerCase());
        if (same) throw new Error(`Another ${config.singular} (${same.name ?? same.label}) already has the ${config.fields.find((f) => f.name === name).label.toLowerCase()} ${data[name]}.`);
      }
      const problem = config.check?.(data, lookups);
      if (problem) throw new Error(problem);
      const ref = record.id ? tdoc(iid, config.collection, record.id) : doc(tcol(iid, config.collection));
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, `${config.singular.toUpperCase().replaceAll(' ', '_')}_${record.id ? 'UPDATED' : 'CREATED'}`, config.collection, ref.id, { name: data.name ?? data.label });
      if (!record.id) {
        batch.set(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        await batch.commit();
        await config.onSaved?.(iid, ref.id, data, today(), true);
      } else {
        batch.update(ref, { ...data, ...Object.fromEntries((config.drop ?? []).map((name) => [name, deleteField()])), updatedAt: serverTimestamp() });
        if (config.copiedTo) {
          const { collection, by, fields } = config.copiedTo;
          const copy = Object.fromEntries(fields.map((name) => [name, data[name]]));
          for (const d of await list(query(tcol(iid, collection), where(by, '==', record.id)))) {
            batch.update(tdoc(iid, collection, d.id), { ...copy, updatedAt: serverTimestamp() });
          }
        }
        await batch.commit();
        // On every save, not only on a change, so saving again repairs copies that are already stale.
        await config.onSaved?.(iid, record.id, data, today(), false);
      }
      onClose(true);
    });
  };

  const options = (f) =>
    f.ref
      ? Object.values(lookups[f.name]).filter((d) => (open(d) || d.id === record[f.name]) && (!f.within || underParent(d, f.within, values[f.within]))).map((d) => ({ value: d.id, label: d[f.ref.label ?? 'name'] ?? d.id }))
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
                onChange={pick(f)}
                hint={f.hint}
              />
            ) : (
              <Input
                key={f.name}
                label={f.label}
                hint={f.hint}
                type={f.type ?? 'text'}
                min={f.min}
                step={f.step}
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
