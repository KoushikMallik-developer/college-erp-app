import { useState } from 'react';
import { doc, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { ROLES, isAdminRole, tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { currentSlots, generateTimetable, periodTimes, roomKey, sectionLabels, semesterLabels, slotLocks, timeClash, weekdayOf } from '../../lib/calc';
import { byId, chunk, currentClass, list, namedClasses, openFilter, removeSlots, sectionClasses } from '../../lib/data';
import { Alert, Button, Input, Loading, Modal, PageHeader, Select, Table, toOptions, useAction, useAsync, useForm, checkCls } from '../../components/ui';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PERIODS = [1, 2, 3, 4, 5, 6, 7, 8];

export default function Timetable() {
  const { role } = useCtx();
  return (
    <>
      <PageHeader title="Timetable" />
      {isAdminRole(role) ? <AdminTimetable /> : role === ROLES.FACULTY ? <MyTimetable by="faculty" /> : <MyTimetable by="student" />}
    </>
  );
}

// period -> [start, end] taken from the slots that carry a time (older slots have none).
const timesOf = (slots) => Object.fromEntries(slots.filter((s) => s.startTime).map((s) => [s.period, [s.startTime, s.endTime]]));
const rowsFor = (slots) => Array.from({ length: Math.max(PERIODS.length, ...slots.map((s) => s.period)) }, (_, i) => i + 1);
const clock = (t) => (t ? `${t[0]}–${t[1]}` : null);

function Grid({ slots, onPick }) {
  const times = timesOf(slots);
  // A teacher's sections can keep different times for one period number; each class then shows its own.
  const mixed = (p) => slots.some((s) => s.period === p && s.startTime && clock([s.startTime, s.endTime]) !== clock(times[p]));
  const at = (d, p) => slots.filter((s) => s.dayOfWeek === d && s.period === p);
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th scope="col">Period</th>{DAYS.map((d) => <th key={d} scope="col">{d}</th>)}</tr>
        </thead>
        <tbody>
          {rowsFor(slots).map((p) => (
            <tr key={p}>
              <th scope="row">{p}{times[p] && !mixed(p) && <div className="muted">{clock(times[p])}</div>}</th>
              {DAYS.map((_, i) => (
                <td key={i}>
                  {at(i + 1, p).map((s) => (
                    <div key={s.id}>
                      {onPick ? (
                        <Button small onClick={() => onPick(s)}>{s.subjectName}</Button>
                      ) : <strong>{s.subjectName}</strong>}
                      <div className="muted">{s.facultyName}{s.ended && ' (assignment ended)'} · {s.room}{s.sectionName && ` · ${s.sectionName}`}</div>
                      {s.startTime && mixed(p) && <div className="muted">{clock([s.startTime, s.endTime])}</div>}
                    </div>
                  ))}
                  {onPick && !at(i + 1, p).length && (
                    <Button small onClick={() => onPick({ dayOfWeek: i + 1, period: p })} aria-label={`Add slot ${DAYS[i]} period ${p}`}>+</Button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MyTimetable({ by }) {
  const { iid, profile } = useCtx();
  const { data, loading, error } = useAsync(async () => {
    if (by === 'faculty') {
      return { slots: await namedClasses(iid, await list(query(tcol(iid, 'timetableSlots'), where('facultyId', '==', profile.facultyId)))) };
    }
    const sectionId = (await currentClass(iid, profile.studentId))?.sectionId;
    return { slots: sectionId ? await list(query(tcol(iid, 'timetableSlots'), where('sectionId', '==', sectionId))) : [], noClass: !sectionId };
  }, [iid]);
  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  if (data.noClass) return <Alert kind="info">You are not enrolled in a class yet.</Alert>;
  return <Grid slots={data.slots} />;
}

function AdminTimetable() {
  const { iid, today } = useCtx();
  const [showOld, setShowOld] = useState(false);
  const [sectionId, setSectionId] = useState('');
  const [editing, setEditing] = useState(null);
  const [generating, setGenerating] = useState(false);
  const sections = useAsync(async () => {
    const [open, rows] = await Promise.all([openFilter(iid), list(tcol(iid, 'sections'))]);
    return sectionLabels(rows, semesterLabels(open.semesters, byId(open.departments), byId(open.courses))).map((s) => ({ ...s, open: open(s) }));
  }, [iid]);
  const slots = useAsync(async () => {
    if (!sectionId) return [];
    const ofSection = (name) => list(query(tcol(iid, name), where('sectionId', '==', sectionId)));
    const [rows, assignments, subjects, faculty] = await Promise.all([ofSection('timetableSlots'), ofSection('teachingAssignments'), list(tcol(iid, 'subjects')), list(tcol(iid, 'faculty'))]);
    return currentSlots(rows, byId(subjects), byId(faculty), byId(assignments));
  }, [iid, sectionId]);
  if (sections.loading) return <Loading />;
  if (sections.error) return <Alert kind="error">{sections.error.message}</Alert>;
  return (
    <>
      <div className="row mb-3">
        <Select label="Section" value={sectionId} onChange={setSectionId} options={toOptions(sections.data.filter((s) => showOld || s.open || s.id === sectionId), 'label')} />
        {sections.data.some((s) => !s.open) && <label className={checkCls}><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show old sections</label>}
        {sectionId && <Button variant="primary" onClick={() => setGenerating(true)}>Generate automatically</Button>}
      </div>
      <Alert kind="error">{slots.error?.message}</Alert>
      {!sectionId && <p className="muted">Choose a section to see and edit its timetable.</p>}
      {sectionId && !slots.loading && slots.data && (
        <Grid slots={slots.data} onPick={(s) => setEditing({ ...s, sectionId, times: timesOf(slots.data) })} />
      )}
      {generating && (
        <Generate sectionId={sectionId} sectionName={sections.data.find((s) => s.id === sectionId)?.label} onClose={(saved) => { setGenerating(false); if (saved) slots.reload(); }} />
      )}
      {editing && (
        <SlotForm
          slot={editing}
          onClose={(saved) => { setEditing(null); if (saved) slots.reload(); }}
        />
      )}
    </>
  );
}

// Classes left out of the pickers because their teacher is inactive; without this the list just looks empty.
function NoTeacher({ rows, not }) {
  if (!rows.length) return null;
  return <Alert kind="info">No teacher, so not {not}: {rows.map((a) => a.subjectName).join(', ')}. Use Replace teacher under Academics.</Alert>;
}

function SlotForm({ slot, onClose }) {
  const { iid, uid, today } = useCtx();
  const isNew = !slot.id;
  const assignments = useAsync(
    () => sectionClasses(iid, slot.sectionId),
    [iid, slot.sectionId],
  );
  const { values, bind } = useForm({
    assignmentId: '', room: slot.room ?? '', dayOfWeek: String(slot.dayOfWeek), period: String(slot.period), start: '', end: '',
  });
  const { busy, error, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const [dayChange, setDayChange] = useState(false);

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (values.room.includes('/')) throw new Error('Room names cannot contain "/".');
      const a = byId(assignments.data)[values.assignmentId] ?? (!isNew && { ...slot, id: slot.assignmentId });
      if (!a) throw new Error('Choose a subject and teacher.');
      // A period nobody has timed yet takes its times from this slot, so every period on the grid ends up with a clock.
      const times = slot.times[values.period] ?? [values.start, values.end];
      if (!times[0] || times[1] <= times[0]) throw new Error('Give the period a start time and an end time after it.');
      const next = {
        sectionId: slot.sectionId, subjectId: a.subjectId, subjectName: a.subjectName, facultyId: a.facultyId,
        facultyName: a.facultyName, assignmentId: a.id, dayOfWeek: Number(values.dayOfWeek), period: Number(values.period),
        room: values.room.trim(), roomKey: roomKey(values.room),
        startTime: times[0], endTime: times[1],
      };
      // A one-day change keeps its own copy of the day, time and room, so a substitute would still be sent to the old place.
      if (!isNew && ['dayOfWeek', 'period', 'startTime', 'roomKey', 'assignmentId'].some((k) => slot[k] !== next[k])) {
        const dates = (await list(query(tcol(iid, 'timetableChanges'), where('slotId', '==', slot.id)))).map((x) => x.date).filter((d) => d >= today()).sort();
        if (dates.length) throw new Error(`This class has a one-day change on ${dates.join(', ')}. Open "Change for one day", pick that date and press "Back to normal for this date", then edit it here.`);
      }
      // Locks only compare period numbers, and sections may keep different times.
      // shortcut: checked here, not in the rules, so two admins saving in the same second can still overlap.
      const booked = await Promise.all([['facultyId', next.facultyId], ['roomKey', next.roomKey], ['sectionId', next.sectionId]]
        .map(([field, value]) => list(query(tcol(iid, 'timetableSlots'), where(field, '==', value)))));
      const taken = booked.flat().find((o) => o.id !== slot.id && o.period !== next.period && timeClash(o, next));
      if (taken) throw new Error(`The ${taken.facultyId === next.facultyId ? 'teacher' : taken.roomKey === next.roomKey ? 'room' : 'section'} is already booked from ${taken.startTime} to ${taken.endTime} that day.`);
      const slotRef = isNew ? doc(tcol(iid, 'timetableSlots')) : tdoc(iid, 'timetableSlots', slot.id);
      const oldLocks = isNew ? [] : slotLocks(slot);
      const newLocks = slotLocks(next);
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, isNew ? 'SLOT_CREATED' : 'SLOT_UPDATED', 'timetableSlots', slotRef.id, { name: `${next.subjectName} — ${next.facultyName}`, when: `${DAYS[next.dayOfWeek - 1]} period ${next.period}` });
      oldLocks.filter((id) => !newLocks.includes(id)).forEach((id) => batch.delete(tdoc(iid, 'timetableLocks', id)));
      newLocks.filter((id) => !oldLocks.includes(id)).forEach((id) =>
        batch.set(tdoc(iid, 'timetableLocks', id), { slotId: slotRef.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      batch.set(slotRef, { ...next, updatedAt: serverTimestamp(), ...(isNew && { createdAt: serverTimestamp() }) });
      try {
        await batch.commit();
      } catch (err) {
        if (err.code === 'permission-denied') throw new Error('That room, teacher or section is already booked in this period.');
        throw err;
      }
      onClose(true);
    });
  };

  const remove = () =>
    run(async () => {
      await removeSlots(iid, [slot], today(), (batch) =>
        audit(batch, { iid, uid }, 'SLOT_DELETED', 'timetableSlots', slot.id, { name: `${slot.subjectName} — ${slot.facultyName}`, when: `${DAYS[slot.dayOfWeek - 1]} period ${slot.period}` }));
      onClose(true);
    });

  if (dayChange) return <DayChange slot={slot} onClose={(saved) => (saved ? onClose(false) : setDayChange(false))} />;

  if (confirming) {
    return (
      <Modal title="Delete this slot?" onClose={() => setConfirming(false)}>
        <Alert kind="error">{error}</Alert>
        <p className="muted">{slot.subjectName}, {slot.facultyName}, room {slot.room}. The room, teacher and section are free in that period again.</p>
        <div className="modal-actions">
          <Button onClick={() => setConfirming(false)} disabled={busy}>Keep it</Button>
          <Button variant="danger" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Delete slot'}</Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={isNew ? 'Add slot' : 'Edit slot'} onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          {isNew || assignments.data ? (
            <Select
              label={isNew ? 'Subject and teacher' : `Subject and teacher (now: ${slot.subjectName}, ${slot.facultyName})`}
              required={isNew}
              value={values.assignmentId}
              onChange={bind('assignmentId').onChange}
              options={(assignments.data ?? []).filter((a) => !a.teacherInactive).map((a) => ({ value: a.id, label: `${a.subjectName} — ${a.facultyName}` }))}
              placeholder={isNew ? 'Select…' : 'Keep current'}
            />
          ) : null}
          <Input label="Room" required {...bind('room')} />
          <Select label="Day" required options={DAYS.map((d, i) => ({ value: String(i + 1), label: d }))} {...bind('dayOfWeek')} />
          <Select label="Period" required options={rowsFor(Object.keys(slot.times).map((p) => ({ period: Number(p) }))).map((p) => ({ value: String(p), label: String(p) }))} {...bind('period')} />
          {!slot.times[values.period] && <>
            <Input label="Period starts" type="time" required {...bind('start')} />
            <Input label="Period ends" type="time" required {...bind('end')} />
          </>}
        </div>
        <NoTeacher rows={(assignments.data ?? []).filter((a) => a.teacherInactive)} not="offered" />
        {assignments.data?.length === 0 && <Alert kind="info">No active teaching assignments for this section yet. Add one under Academics.</Alert>}
        <div className="row mt-3">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          {!isNew && <Button disabled={busy} onClick={() => setDayChange(true)}>Change for one day</Button>}
          {!isNew && <Button variant="danger" disabled={busy} onClick={() => setConfirming(true)}>Delete slot</Button>}
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

// A cancelled class or a substitute teacher for one date. The timetable itself does not change.
function DayChange({ slot, onClose }) {
  const { iid, uid, today } = useCtx();
  const faculty = useAsync(() => list(query(tcol(iid, 'faculty'), where('status', '==', 'ACTIVE'))), [iid]);
  const { values, bind } = useForm({ date: today(), type: 'CANCELLED', substituteId: '', reason: '' });
  const { busy, error, run } = useAction();
  const id = `${values.date}_${slot.id}`;

  const save = (e) => {
    e.preventDefault();
    run(async () => {
      if (weekdayOf(values.date) !== slot.dayOfWeek) throw new Error(`This class is on ${DAYS[slot.dayOfWeek - 1]}. Pick a ${DAYS[slot.dayOfWeek - 1]}.`);
      const sub = values.type === 'SUBSTITUTE' && byId(faculty.data)[values.substituteId];
      if (values.type === 'SUBSTITUTE' && !sub) throw new Error('Choose the substitute teacher.');
      // shortcut: the substitute's own classes in that period are not checked, check the teacher is free before saving.
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'CLASS_CHANGED', 'timetableChanges', id, { name: `${slot.subjectName} on ${values.date}`, type: values.type });
      batch.set(tdoc(iid, 'timetableChanges', id), {
        date: values.date, slotId: slot.id, sectionId: slot.sectionId, type: values.type, reason: values.reason.trim(),
        facultyId: slot.facultyId, subjectName: slot.subjectName, dayOfWeek: slot.dayOfWeek, period: slot.period,
        startTime: slot.startTime ?? null, endTime: slot.endTime ?? null, room: slot.room,
        ...(sub && { substituteFacultyId: sub.id, substituteFacultyName: sub.name }), createdAt: serverTimestamp(),
      });
      await batch.commit();
      onClose(true);
    });
  };
  const restore = () => run(async () => {
    const batch = writeBatch(db);
    audit(batch, { iid, uid }, 'CLASS_CHANGE_REMOVED', 'timetableChanges', id, { name: `${slot.subjectName} on ${values.date}` });
    batch.delete(tdoc(iid, 'timetableChanges', id));
    await batch.commit();
    onClose(true);
  });

  return (
    <Modal title="Change for one day" onClose={() => onClose(false)}>
      <form onSubmit={save}>
        <Alert kind="error">{error}</Alert>
        <p className="muted mt-0">{slot.subjectName}, {slot.facultyName}, period {slot.period}. Students and teachers see this on their dashboard that day.</p>
        <div className="form-grid">
          <Input label="Date" type="date" required min={today()} {...bind('date')} />
          <Select label="What happens" required placeholder="Choose…" options={[{ value: 'CANCELLED', label: 'Class is cancelled' }, { value: 'SUBSTITUTE', label: 'A substitute teacher takes it' }]} {...bind('type')} />
          {values.type === 'SUBSTITUTE' && (
            <Select label="Substitute teacher" required options={(faculty.data ?? []).filter((f) => f.id !== slot.facultyId).map((f) => ({ value: f.id, label: f.name }))} {...bind('substituteId')} />
          )}
          <Input label="Reason (optional)" required={false} {...bind('reason')} />
        </div>
        <div className="row mt-3">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save change'}</Button>
          <Button disabled={busy} onClick={restore}>Back to normal for this date</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

// Why a class could not be placed, as the generator reports it.
const WHY = {
  teacher: (name) => `${name || 'The teacher'} is already booked in most periods. Move one of those classes or choose fewer classes per week.`,
  room: () => 'No room is free in the periods this section has open. Add another room.',
  section: () => "This section's periods are full. Choose fewer classes per week or add a period or a day.",
};

// Builds a week for one section from its active teaching assignments, around everything already booked.
function Generate({ sectionId, sectionName, onClose }) {
  const { iid, uid, today } = useCtx();
  const assignments = useAsync(
    () => sectionClasses(iid, sectionId), [iid, sectionId],
  );
  const { values, bind, set } = useForm({ rooms: '', start: '09:00', end: '15:00', mins: '45', days: [1, 2, 3, 4, 5], perWeek: {}, clear: false });
  const [plan, setPlan] = useState(null);
  const [progress, setProgress] = useState('');
  const { busy, error, run } = useAction();

  const toggleDay = (d) => set((v) => ({ ...v, days: v.days.includes(d) ? v.days.filter((x) => x !== d) : [...v.days, d].sort() }));
  const sessions = (a) => values.perWeek[a.id] ?? 3;
  // A class without a teacher cannot be scheduled. Its current periods are left alone, not removed with the rest.
  const taught = (assignments.data ?? []).filter((a) => !a.teacherInactive);
  const skipped = (assignments.data ?? []).filter((a) => a.teacherInactive);
  const skippedNote = <NoTeacher rows={skipped} not="scheduled (current periods stay)" />;

  const generate = (e) => {
    e.preventDefault();
    run(async () => {
      const names = [...new Map(values.rooms.split(',').map((r) => r.trim()).filter(Boolean).map((r) => [roomKey(r), r]))];
      if (!names.length) throw new Error('Enter at least one room.');
      if (names.some(([key]) => key.includes('/'))) throw new Error('Room names cannot contain "/".');
      if (!values.days.length) throw new Error('Choose at least one day.');
      const asked = periodTimes(values.start, values.end, values.mins);
      if (!asked.length) throw new Error('The college must end after it starts, and a class must be at least 5 minutes and fit in the day.');
      const requirements = taught.map((a) => ({ id: a.id, facultyId: a.facultyId, perWeek: Number(sessions(a)) })).filter((r) => r.perWeek > 0);
      if (!requirements.length) throw new Error('Give at least one subject some classes per week.');
      const keys = names.map(([key]) => key);
      const facultyIds = [...new Set(taught.map((a) => a.facultyId))];
      // Only what can clash: these teachers' classes, these rooms' classes, and this section's own. Not the whole college.
      const [byFaculty, byRoom, own] = await Promise.all([
        Promise.all(chunk(facultyIds, 30).map((ids) => list(query(tcol(iid, 'timetableSlots'), where('facultyId', 'in', ids))))),
        Promise.all(chunk(keys, 30).map((ks) => list(query(tcol(iid, 'timetableSlots'), where('roomKey', 'in', ks))))),
        list(query(tcol(iid, 'timetableSlots'), where('sectionId', '==', sectionId))),
      ]);
      const all = new Map([...byFaculty.flat(), ...byRoom.flat(), ...own].map((x) => [x.id, x]));
      const stays = new Set(skipped.map((a) => a.id));
      const removed = values.clear ? own.filter((x) => !stays.has(x.assignmentId)) : [];
      const gone = new Set(removed.map((x) => x.id));
      const kept = [...all.values()].filter((x) => !gone.has(x.id));
      // The timetable shows one time per period, so a period this section keeps a class in keeps its time all week.
      const used = timesOf(kept.filter((x) => x.sectionId === sectionId));
      const times = asked.map((t, i) => used[i + 1] ?? t);
      const late = times.findIndex((t, i) => i > 0 && t[0] < times[i - 1][1]);
      if (late > 0) throw new Error(`Period ${late + 1} (${clock(times[late])}) would start before period ${late} (${clock(times[late - 1])}) ends, because this section's current classes keep their times. Change the college hours or the minutes per class, or tick the box to remove the current timetable first.`);
      const busy = new Set(kept.flatMap(slotLocks));
      // A period with another number can still run at the same clock time.
      kept.forEach((x) => times.forEach(([startTime, endTime], i) => {
        if (timeClash(x, { dayOfWeek: x.dayOfWeek, startTime, endTime })) slotLocks({ ...x, period: i + 1 }).forEach((id) => busy.add(id));
      }));
      const periods = times.map((_, i) => i + 1);
      const result = generateTimetable({ sectionId, requirements, days: values.days, periods, rooms: keys, busy });
      setPlan({ ...result, requirements, kept: kept.filter((x) => x.sectionId === sectionId), roomName: Object.fromEntries(names), remove: removed, periods, times });
    });
  };

  const save = () =>
    run(async () => {
      const byAssignment = byId(assignments.data);
      const log = (batch) => audit(batch, { iid, uid }, 'TIMETABLE_GENERATED', 'sections', sectionId, { name: sectionName, removed: plan.remove.length, planned: plan.placements.length });
      // The old week goes first, so its places are free for the new one.
      await removeSlots(iid, plan.remove, today(), log);
      const items = plan.placements.map((pl) => {
        const a = byAssignment[pl.id];
        return {
          ref: doc(tcol(iid, 'timetableSlots')),
          slot: {
            sectionId, subjectId: a.subjectId, subjectName: a.subjectName, facultyId: a.facultyId, facultyName: a.facultyName,
            assignmentId: a.id, dayOfWeek: pl.dayOfWeek, period: pl.period, room: plan.roomName[pl.roomKey], roomKey: pl.roomKey,
            startTime: plan.times[pl.period - 1][0], endTime: plan.times[pl.period - 1][1],
          },
        };
      });
      let done = 0;
      try {
        // A slot needs three lookups in the rules and a batch allows about 20, so five at a time.
        for (const part of chunk(items, 5)) {
          const batch = writeBatch(db);
          if (!done && !plan.remove.length) log(batch); // otherwise it went with the removed periods
          part.forEach(({ ref, slot }) => {
            slotLocks(slot).forEach((id) => batch.set(tdoc(iid, 'timetableLocks', id), { slotId: ref.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
            batch.set(ref, { ...slot, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          });
          await batch.commit();
          done += part.length;
          setProgress(`Saved ${done} of ${items.length}`);
        }
      } catch (err) {
        if (err.code === 'permission-denied') {
          throw new Error(`Saved ${done} of ${items.length} classes, then a room or teacher was booked by someone else. Generate again to fill the rest.`);
        }
        throw err;
      }
      onClose(true);
    });

  if (assignments.loading) return <Modal wide title="Generate timetable" onClose={() => onClose(false)}><Loading /></Modal>;

  if (plan) {
    const subject = byId(assignments.data);
    const at = (d, p) => plan.placements.filter((x) => x.dayOfWeek === d && x.period === p);
    const keptAt = (d, p) => plan.kept.filter((x) => x.dayOfWeek === d && x.period === p);
    const missing = plan.unplaced.reduce((n, u) => n + u.missing, 0);
    return (
      <Modal wide title="Generate timetable" onClose={busy ? () => {} : () => onClose(Boolean(error))}>
        <Alert kind="error">{error}</Alert>
        {skippedNote}
        {plan.unplaced.length > 0 && (
          <Alert kind="error">
            Only <strong>{plan.placements.length}</strong> of <strong>{plan.placements.length + missing}</strong> classes could be placed. Saving now leaves the rest out:
            <ul>{plan.unplaced.map((u) => <li key={u.id}>{subject[u.id].subjectName}: {u.missing} class{u.missing === 1 ? '' : 'es'} left out. {WHY[u.why](subject[u.id].facultyName)}</li>)}</ul>
          </Alert>
        )}
        <p><strong>{plan.placements.length}</strong> classes will be added{plan.remove.length > 0 && <>, after removing this section's <strong>{plan.remove.length}</strong> current classes</>}.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Period</th>{values.days.map((d) => <th key={d} scope="col">{DAYS[d - 1]}</th>)}</tr></thead>
            <tbody>
              {plan.periods.map((p) => (
                <tr key={p}>
                  <th scope="row">{p}<div className="muted">{clock(plan.times[p - 1])}</div></th>
                  {values.days.map((d) => (
                    <td key={d}>
                      {at(d, p).map((x) => <div key={x.id}><strong>{subject[x.id].subjectName}</strong><div className="muted">{plan.roomName[x.roomKey]}</div></div>)}
                      {keptAt(d, p).map((x) => <div key={x.id} className="muted">{x.subjectName} (already there)</div>)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="modal-actions">
          <Button onClick={() => setPlan(null)} disabled={busy}>Back</Button>
          <Button variant="primary" onClick={save} disabled={busy || !plan.placements.length}>
            {busy ? progress || 'Saving…' : plan.unplaced.length ? 'Save what fits' : plan.remove.length ? 'Replace the timetable' : 'Save timetable'}
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal wide title="Generate timetable" onClose={() => onClose(false)}>
      <form onSubmit={generate}>
        <Alert kind="error">{error}</Alert>
        {skippedNote}
        {taught.length === 0 ? (
          !skipped.length && <Alert kind="info">This section has no active teaching assignments yet. Add them under Academics first.</Alert>
        ) : (
          <>
            <fieldset className="mx-0 mt-0 mb-3 flex flex-wrap gap-x-4 gap-y-1 border-0 p-0 [&>legend]:mb-1.5 [&>legend]:p-0 [&>legend]:text-[13px] [&>legend]:font-semibold">
              <legend>School days</legend>
              {DAYS.map((name, i) => (
                <label key={name} className={checkCls}>
                  <input type="checkbox" checked={values.days.includes(i + 1)} onChange={() => toggleDay(i + 1)} /> {name}
                </label>
              ))}
            </fieldset>
            <div className="form-grid">
              <Input label="College starts" type="time" required {...bind('start')} />
              <Input label="College ends" type="time" required {...bind('end')} />
              <Input label="Minutes per class" type="number" min="5" step="5" required hint={`${periodTimes(values.start, values.end, values.mins).length} classes fit in a day`} {...bind('mins')} />
              <Input label="Rooms" required hint="Separate with commas. The first is this section's own; the others are used when it is taken." {...bind('rooms')} />
            </div>
            <h3>Classes per week</h3>
            <Table plain
              rows={taught}
              columns={[
                { key: 'subjectName', label: 'Subject' },
                { key: 'facultyName', label: 'Teacher' },
                {
                  key: 'n', label: 'Per week',
                  render: (a) => (
                    <input type="number" min="0" max="12" aria-label={`Classes per week for ${a.subjectName}`} value={sessions(a)}
                      onChange={(e) => set((v) => ({ ...v, perWeek: { ...v.perWeek, [a.id]: e.target.value } }))} />
                  ),
                },
              ]}
            />
            <label className={checkCls}>
              <input type="checkbox" checked={values.clear} onChange={(e) => set((v) => ({ ...v, clear: e.target.checked }))} />
              Remove this section's current timetable first (otherwise only empty periods are filled)
            </label>
          </>
        )}
        <div className="row">
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy || taught.length === 0}>{busy ? 'Working…' : 'Generate'}</Button>
        </div>
      </form>
    </Modal>
  );
}
