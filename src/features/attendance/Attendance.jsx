import { useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { ROLES, isWardRole, tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { MIN_ATTENDANCE, STATUSES, attendanceAdvice, addDays, attendanceBySubject, attendanceEntries, defaultPeriod, groupByCost, percent, periodChoices, pickMark, planAttendanceWrites, recordKey, toCsv } from '../../lib/calc';
import { byId, currentClass, list, loadByIds, namedClasses } from '../../lib/data';
import { searchPeople } from '../../components/SearchPalette';
import { Alert, Badge, Button, Input, Loading, PageHeader, Select, Switch, Table, Tabs, downloadCsv, useAction, useAsync, linkBtn, linkList } from '../../components/ui';

export default function Attendance() {
  const { role } = useCtx();
  if (isWardRole(role)) return <><PageHeader title={role === ROLES.PARENT ? 'Attendance' : 'My attendance'} /><MyAttendance /></>;
  if (role === ROLES.FACULTY) return <><PageHeader title="Attendance" /><ClassRegister /></>;
  return <AdminAttendance />;
}

function AdminAttendance() {
  const [tab, setTab] = useState('reports');
  return (
    <>
      <PageHeader title="Attendance" />
      <Tabs value={tab} onChange={setTab}
        tabs={[{ value: 'reports', label: 'Class reports' }, { value: 'student', label: 'By student' }, { value: 'faculty', label: 'Faculty attendance' }]} />
      {tab === 'reports' ? <Reports /> : tab === 'student' ? <StudentLookup /> : <FacultyRegister />}
    </>
  );
}

const STATUS_BTN = 'min-h-[34px] cursor-pointer border-0 border-r border-line bg-card px-[13px] py-[7px] text-xs font-medium text-muted last:border-r-0 aria-pressed:font-bold phone:min-h-11';
const STATUS_ON = { PRESENT: 'aria-pressed:bg-ok-soft aria-pressed:text-ok', ABSENT: 'aria-pressed:bg-bad-soft aria-pressed:text-bad', LEAVE: 'aria-pressed:bg-warn-soft aria-pressed:text-warn' };

function StatusButtons({ value, onChange }) {
  return (
    <div className="inline-flex overflow-hidden rounded-[7px] border border-field" role="group">
      {STATUSES.map((s) => (
        <button key={s} type="button" className={`${STATUS_BTN} ${STATUS_ON[s]}`} aria-pressed={value === s} onClick={() => onChange(s)}>
          {s[0] + s.slice(1).toLowerCase()}
        </button>
      ))}
    </div>
  );
}

const PERIODS = [1, 2, 3, 4, 5, 6, 7, 8];
const NOT_YET = 'Attendance cannot be taken for a future date.';

// Subject, section and teacher; an ended class also says since when, so repeated ones can be told apart.
const classLabel = (a, teacher = true) => [
  a.subjectName, a.sectionName ?? 'Section', teacher && a.facultyName,
].filter(Boolean).join(' · ') + (a.active ? '' : ` (ended${a.createdAt?.toDate ? `, from ${a.createdAt.toDate().toLocaleDateString()}` : ''})`);

function ClassRegister() {
  const { iid, uid, profile, today, now, has } = useCtx();
  const [assignmentId, setAssignmentId] = useState('');
  const [date, setDate] = useState(today());
  const [picked, setPicked] = useState('');
  const assignments = useAsync(async () => {
    const [classes, slots] = await Promise.all([
      list(query(tcol(iid, 'teachingAssignments'), where('facultyId', '==', profile.facultyId), where('active', '==', true))),
      // Timetable switched off or not readable: plain periods 1-8.
      has('timetable') ? list(query(tcol(iid, 'timetableSlots'), where('facultyId', '==', profile.facultyId))).catch(() => []) : [],
    ]);
    return { classes: await namedClasses(iid, classes, true), slots };
  }, [iid]);
  if (assignments.loading) return <Loading />;
  const { classes, slots } = assignments.data ?? { classes: [], slots: [] };
  const a = classes.find((x) => x.id === assignmentId);
  const choices = a && date ? periodChoices(slots, a.id, date) : [];
  const period = choices.some((c) => c.value === picked) ? picked : choices.length ? defaultPeriod(choices, date === today(), now().minutes) : '1';
  return (
    <>
      <Alert kind="error">{assignments.error?.message}</Alert>
      <div className="row mb-3">
        <Select label="Class" value={assignmentId} onChange={(v) => { setAssignmentId(v); setPicked(''); }}
          options={classes.map((x) => ({ value: x.id, label: classLabel(x, false) }))} />
        <Input label="Date" type="date" max={today()} value={date} onChange={(v) => { setDate(v); setPicked(''); }} />
        <Select label="Period" value={period} onChange={setPicked} options={choices.length ? choices : PERIODS.map((p) => ({ value: String(p), label: String(p) }))} />
      </div>
      {classes.length === 0 && <Alert kind="info">You have no active classes. Ask an admin to assign you to one.</Alert>}
      {date > today() && <Alert kind="info">{NOT_YET}</Alert>}
      {a && date && date <= today() && <Register key={`${a.id}${date}${period}`} a={a} date={date} period={Number(period)} ctx={{ iid, uid }} />}
    </>
  );
}

function Register({ a, date, period, ctx }) {
  const key = recordKey(date, period);
  const { data, loading, error, reload } = useAsync(async () => {
    const [enrollments, saved] = await Promise.all([
      list(query(tcol(ctx.iid, 'enrollments'), where('semesterId', '==', a.semesterId), where('sectionId', '==', a.sectionId))),
      list(query(tcol(ctx.iid, 'studentAttendance'), where('assignmentId', '==', a.id), where('facultyId', '==', a.facultyId))),
    ]);
    const roster = enrollments.filter((e) => e.status === 'ACTIVE').sort((x, y) => x.enrollmentNumber.localeCompare(y.enrollmentNumber));
    return { roster, saved: byId(saved.map((d) => ({ ...d, id: d.studentId }))) };
  }, [a.id, key]);
  const [picked, setPicked] = useState({});
  const { busy, error: err, done, run } = useAction();

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  const earlier = (s) => data.saved[s.studentId]?.records?.[key];
  const statusOf = (s) => picked[s.studentId] ?? earlier(s) ?? 'PRESENT';

  const save = () =>
    run(async () => {
      const writes = planAttendanceWrites(data.roster, data.saved, key, statusOf).map(({ student: s, next, kind, old }) => {
        const ref = tdoc(ctx.iid, 'studentAttendance', `${s.studentId}_${a.id}`);
        const stamp = { updatedBy: ctx.uid, updatedAt: serverTimestamp() };
        // cost = rule lookups: a new record checks the enrollment (1); an edit checks its audit entry (exists + existsAfter, 2).
        if (kind === 'create') {
          return {
            cost: 1,
            run: (b) => b.set(ref, {
              studentId: s.studentId, subjectId: a.subjectId, semesterId: a.semesterId, sectionId: a.sectionId,
              assignmentId: a.id, facultyId: a.facultyId, records: { [key]: next }, createdAt: serverTimestamp(), ...stamp,
            }),
          };
        }
        if (kind === 'add') return { cost: 0, run: (b) => b.update(ref, { [`records.${key}`]: next, ...stamp }) };
        // Changing an existing mark: each edit gets its own new audit entry with the old and new value.
        return {
          cost: 2,
          run: (b) => {
            const auditId = audit(b, ctx, 'ATTENDANCE_EDIT', 'studentAttendance', ref.id, { name: s.studentName, key, old, new: next });
            b.update(ref, { [`records.${key}`]: next, ...stamp, auditId });
          },
        };
      });
      const counts = { PRESENT: 0, ABSENT: 0, LEAVE: 0 };
      data.roster.forEach((s) => counts[statusOf(s)]++);
      const session = {
        assignmentId: a.id, sectionId: a.sectionId, subjectId: a.subjectId, facultyId: a.facultyId, date, period,
        presentCount: counts.PRESENT, absentCount: counts.ABSENT, leaveCount: counts.LEAVE, updatedAt: serverTimestamp(),
      };
      // The rules allow about 20 lookups per batch and 3 are always used (user, college, assignment): stay at 14.
      const groups = groupByCost(writes, 14);
      try {
        for (let i = 0; i < groups.length; i++) {
          const batch = writeBatch(db);
          groups[i].forEach((w) => w.run(batch));
          if (i === groups.length - 1) batch.set(tdoc(ctx.iid, 'classSessions', `${a.id}_${date}_${period}`), session);
          await batch.commit();
        }
        if (!groups.length) {
          const batch = writeBatch(db);
          batch.set(tdoc(ctx.iid, 'classSessions', `${a.id}_${date}_${period}`), session);
          await batch.commit();
        }
      } catch (e) {
        reload(); // earlier groups are saved, and the class list may have changed: saving again must start from what is there
        throw e;
      }
      setPicked({});
      reload();
    }, 'Attendance saved.');

  return (
    <div className="card">
      <Alert kind="error">{err}</Alert>
      <Alert kind="ok">{done}</Alert>
      {data.roster.length === 0 ? <p className="muted">No active students are enrolled in this section.</p> : (
        <>
          <div className="row" style={{ marginBottom: 8 }}>
            <Button small onClick={() => setPicked(Object.fromEntries(data.roster.map((s) => [s.studentId, 'PRESENT'])))}>All present</Button>
            <span className="muted">Students already marked for this period show "saved". Changing a saved mark is logged.</span>
          </div>
          <Table plain
            rows={data.roster.map((s) => ({ ...s, id: s.studentId }))}
            columns={[
              { key: 'enrollmentNumber', label: 'Enrollment no.' },
              { key: 'studentName', label: 'Name' },
              { key: 'status', label: 'Status', render: (s) => <StatusButtons value={statusOf(s)} onChange={(v) => setPicked({ ...picked, [s.studentId]: v })} /> },
              { key: 'saved', label: '', render: (s) => earlier(s) && <Badge>saved</Badge> },
            ]}
          />
          <div className="row mt-3">
            <Button variant="primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save attendance'}</Button>
          </div>
        </>
      )}
    </div>
  );
}

function FacultyRegister() {
  const { iid, uid, today } = useCtx();
  const [date, setDate] = useState(today());
  const { data, loading, error, reload } = useAsync(async () => {
    const [faculty, saved] = await Promise.all([
      list(query(tcol(iid, 'faculty'), where('status', '==', 'ACTIVE'))),
      list(query(tcol(iid, 'facultyAttendance'), where('date', '==', date))),
    ]);
    return { faculty, saved: byId(saved.map((d) => ({ ...d, id: d.facultyId }))) };
  }, [iid, date]);
  const [picked, setPicked] = useState({});
  const { busy, error: err, done, run } = useAction();

  const save = () =>
    run(async () => {
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'FACULTY_ATTENDANCE_SAVED', 'facultyAttendance', date, { date, marked: Object.keys(picked).length });
      for (const [facultyId, status] of Object.entries(picked)) {
        const mark = tdoc(iid, 'facultyAttendance', `${facultyId}_${date}`);
        if (status) batch.set(mark, { facultyId, date, status, markedBy: uid, updatedAt: serverTimestamp() });
        else batch.delete(mark);
      }
      await batch.commit();
      setPicked({});
      reload();
    }, 'Saved.');

  return (
    <>
      <div className="row mb-3">
        <Input label="Date" type="date" max={today()} value={date} onChange={(v) => { setDate(v); setPicked({}); }} />
      </div>
      <Alert kind="error">{error?.message || err}</Alert>
      <Alert kind="ok">{done}</Alert>
      {date > today() ? <Alert kind="info">{NOT_YET}</Alert> : loading ? <Loading /> : data && (
        <>
          <Table plain
            rows={data.faculty}
            columns={[
              { key: 'name', label: 'Name' },
              { key: 'employeeCode', label: 'Code' },
              { key: 'status', label: 'Status', render: (f) => (
                <StatusButtons value={picked[f.id] ?? data.saved[f.id]?.status} onChange={(v) => setPicked((p) => pickMark(p, f.id, v, data.saved[f.id]?.status))} />
              ) },
            ]}
          />
          <div className="row mt-3">
            <Button variant="primary" disabled={busy || !Object.keys(picked).length} onClick={save}>Save faculty attendance</Button>
            <span className="muted">{Object.keys(picked).length ? 'Press Save to keep your changes.' : 'Choose Present, Absent or Leave. Press the chosen one again to clear it.'}</span>
          </div>
        </>
      )}
    </>
  );
}

// Record keys look like dYYYYMMDD_p.
function keyInRange(k, from, to) {
  const d = k.slice(1, 9);
  const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return (!from || iso >= from) && (!to || iso <= to);
}

// The report's time range: the last 7 days unless changed. An empty date means no limit on that side.
function useRange() {
  const { today } = useCtx();
  const [days, setDays] = useState('7');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const { from, to } = days === 'custom' ? custom : { from: days ? addDays(today(), 1 - days) : '', to: '' };
  const fields = (
    <>
      <Select label="Time range" value={days} onChange={setDays} placeholder="All time"
        options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '60', label: 'Last 60 days' }, { value: 'custom', label: 'Custom dates' }]} />
      {days === 'custom' && <>
        <Input label="From" type="date" value={custom.from} onChange={(v) => setCustom({ ...custom, from: v })} />
        <Input label="To" type="date" value={custom.to} onChange={(v) => setCustom({ ...custom, to: v })} />
      </>}
    </>
  );
  return { from, to, fields };
}

// Admin: find one student by name or enrollment number and see their attendance in every subject.
function StudentLookup() {
  const { iid } = useCtx();
  const [text, setText] = useState('');
  const [found, setFound] = useState(null);
  const [student, setStudent] = useState(null);
  const { from, to, fields } = useRange();
  const search = useAction();
  const report = useAsync(async () => {
    if (!student) return null;
    const docs = await list(query(tcol(iid, 'studentAttendance'), where('studentId', '==', student.id)));
    return { docs, subjects: await loadByIds(iid, 'subjects', docs.map((d) => d.subjectId)) };
  }, [iid, student?.id]);

  const go = (e) => {
    e.preventDefault();
    if (text.trim()) search.run(async () => { setStudent(null); setFound((await searchPeople(iid, text)).students); });
  };
  const rows = Object.entries(attendanceBySubject(
    (report.data?.docs ?? []).map((d) => ({ ...d, records: Object.fromEntries(Object.entries(d.records ?? {}).filter(([k]) => keyInRange(k, from, to))) })),
  )).filter(([, t]) => t.present + t.absent + t.leave > 0) // a subject with nothing in the range is not "0 attended"
    .map(([id, t]) => ({ id, subject: report.data.subjects[id]?.name ?? id, ...t }));
  const overall = percent(rows.reduce((n, r) => n + r.present, 0), rows.reduce((n, r) => n + r.absent, 0));

  return (
    <>
      <form className="row mb-3" onSubmit={go}>
        <Input label="Student name or enrollment number" value={text} onChange={setText} />
        <Button variant="primary" type="submit" disabled={search.busy || !text.trim()}>{search.busy ? 'Searching…' : 'Search'}</Button>
      </form>
      <Alert kind="error">{search.error || report.error?.message}</Alert>
      {found && !student && (found.length === 0 ? <p className="muted">No student found.</p> : (
        <ul className={linkList} style={{ marginBottom: 16 }}>
          {found.map((s) => <li key={s.id}><button type="button" className={linkBtn} onClick={() => setStudent(s)}>{s.name} <span className="muted">{s.enrollmentNumber}</span></button></li>)}
        </ul>
      ))}
      {student && (
        <>
          <div className="row mb-3">
            <div className="card" style={{ marginBottom: 0, flex: 1, minWidth: 220 }}>
              <strong>{student.name}</strong> <span className="muted">{student.enrollmentNumber}</span>
              <div className="text-4xl leading-[1.1] font-semibold tracking-[-1px] tabular-nums">{overall === null ? '—' : `${overall}%`}</div><div className="mt-2 text-xs font-medium text-muted">Overall attendance</div>
            </div>
            {fields}
            <Button onClick={() => setStudent(null)}>Change student</Button>
          </div>
          {report.loading ? <Loading /> : (
            <Table
              rows={rows}
              empty="No attendance recorded for this student in this time range."
              columns={[
                { key: 'subject', label: 'Subject' }, { key: 'present', label: 'Present' }, { key: 'absent', label: 'Absent' }, { key: 'leave', label: 'Leave' },
                { key: 'percent', label: '%', render: (r) => (r.percent === null ? '—' : <Badge kind={r.percent < MIN_ATTENDANCE ? 'bad' : 'ok'}>{r.percent}%</Badge>) },
              ]}
            />
          )}
          <p className="muted">Percentage = present ÷ (present + absent). Leave is not counted.</p>
        </>
      )}
    </>
  );
}

function Reports() {
  const { iid } = useCtx();
  const [assignmentId, setAssignmentId] = useState('');
  const { from, to, fields } = useRange();
  const [find, setFind] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [ended, setEnded] = useState(false); // ended classes pile up every year, so they are read only when asked for
  const assignments = useAsync(async () => {
    const rows = await namedClasses(iid, await list(ended ? tcol(iid, 'teachingAssignments') : query(tcol(iid, 'teachingAssignments'), where('active', '==', true))));
    // Running classes first, then by subject and section.
    return rows.map((a) => ({ ...a, label: classLabel(a) })).sort((x, y) => Number(y.active) - Number(x.active) || x.label.localeCompare(y.label));
  }, [iid, ended]);
  const report = useAsync(async () => {
    if (!assignmentId) return null;
    const a = assignments.data.find((x) => x.id === assignmentId);
    const [enrollments, docs] = await Promise.all([
      list(query(tcol(iid, 'enrollments'), where('semesterId', '==', a.semesterId), where('sectionId', '==', a.sectionId))),
      list(query(tcol(iid, 'studentAttendance'), where('assignmentId', '==', assignmentId))),
    ]);
    return { running: a.active, enrollments, docs: byId(docs.map((d) => ({ ...d, id: d.studentId }))) };
  }, [assignmentId]);

  const inRange = (k) => keyInRange(k, from, to);
  const rows = (report.data?.enrollments ?? [])
    .filter((e) => e.status !== 'WITHDRAWN')
    .map((e) => {
      const d = report.data.docs[e.studentId];
      const filtered = { ...d, records: Object.fromEntries(Object.entries(d?.records ?? {}).filter(([k]) => inRange(k))) };
      const t = Object.values(attendanceBySubject([filtered]))[0] ?? { present: 0, absent: 0, leave: 0, percent: null };
      return { id: e.studentId, enrolled: report.data.running && e.status === 'ACTIVE', enrollmentNumber: e.enrollmentNumber, name: e.studentName, ...t };
    })
    // A section is used again every year: besides the students of a running class, only those marked in this class belong here.
    .filter((r) => r.enrolled || r.present + r.absent + r.leave > 0)
    .filter((r) => !find || `${r.enrollmentNumber} ${r.name}`.toLowerCase().includes(find.toLowerCase()))
    .filter((r) => !lowOnly || (r.percent !== null && r.percent < MIN_ATTENDANCE));

  const csv = () =>
    downloadCsv('attendance.csv', toCsv([
      ['Enrollment no.', 'Name', 'Present', 'Absent', 'Leave', 'Percent'],
      ...rows.map((r) => [r.enrollmentNumber, r.name, r.present, r.absent, r.leave, r.percent ?? '']),
    ]));

  return (
    <>
      <div className="row mb-3">
        <Select label="Class (subject and section)" value={assignmentId} onChange={setAssignmentId}
          options={(assignments.data ?? []).map((a) => ({ value: a.id, label: a.label }))} />
        <Switch label="Include ended classes" checked={ended} onChange={(v) => { setEnded(v); setAssignmentId(''); }} />
        {fields}
        <Input label="Find student" value={find} onChange={setFind} />
        <Button onClick={() => setLowOnly(!lowOnly)} aria-pressed={lowOnly} variant={lowOnly ? 'primary' : undefined}>Under {MIN_ATTENDANCE}% only</Button>
        <Button onClick={csv} disabled={!rows.length}>Export CSV</Button>
        <Button onClick={() => window.print()} disabled={!rows.length}>Print</Button>
      </div>
      <Alert kind="error">{report.error?.message}</Alert>
      {assignmentId && <p className="hidden print:block">{assignments.data?.find((a) => a.id === assignmentId)?.subjectName} · {from || 'start'} to {to || 'today'}{lowOnly ? ` · under ${MIN_ATTENDANCE}%` : ''}</p>}
      {report.loading && assignmentId ? <Loading /> : (
        <Table
          rows={rows}
          empty={assignmentId ? 'No attendance in this time range.' : 'Choose a class to see its report.'}
          columns={[
            { key: 'enrollmentNumber', label: 'Enrollment no.' }, { key: 'name', label: 'Name' },
            { key: 'present', label: 'Present' }, { key: 'absent', label: 'Absent' }, { key: 'leave', label: 'Leave' },
            { key: 'percent', label: '%', render: (r) => (r.percent === null ? '—' : <Badge kind={r.percent < MIN_ATTENDANCE ? 'bad' : 'ok'}>{r.percent}%</Badge>) },
          ]}
        />
      )}
      <p className="muted">Percentage = present ÷ (present + absent). Leave is not counted.</p>
    </>
  );
}

const STATUS_LOOK = { PRESENT: ['ok', 'Present'], ABSENT: ['bad', 'Absent'], LEAVE: ['warn', 'Leave'] };
const longDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// "Attend the next 4 classes to get back to 75%" or "You can miss 2 more classes and stay above 75%".
function AdviceLine({ present, absent }) {
  const a = attendanceAdvice(present, absent);
  if (!a) return null;
  return a.ok
    ? <span className="text-xs font-medium text-ok">{a.spare > 0 ? `You can miss ${a.spare} more ${a.spare === 1 ? 'class' : 'classes'} and stay above ${MIN_ATTENDANCE}%` : `Do not miss the next class to stay above ${MIN_ATTENDANCE}%`}</span>
    : <span className="text-xs font-semibold text-bad">Attend the next {a.need} {a.need === 1 ? 'class' : 'classes'} in a row to get back to {MIN_ATTENDANCE}%</span>;
}

// One card per subject; a click opens that subject's marks date by date.
function MyAttendance() {
  const { iid, profile } = useCtx();
  const [open, setOpen] = useState(null);
  const { data, loading, error } = useAsync(async () => {
    const [docs, now] = await Promise.all([
      list(query(tcol(iid, 'studentAttendance'), where('studentId', '==', profile.studentId))),
      currentClass(iid, profile.studentId),
    ]);
    const S = await loadByIds(iid, 'subjects', docs.map((d) => d.subjectId)); // only theirs: every student opens this
    const mine = {};
    for (const d of docs) (mine[d.subjectId] ??= []).push(d);
    return Object.entries(attendanceBySubject(docs)).map(([id, t]) => ({
      id, subject: S[id]?.name ?? id, ...t, entries: attendanceEntries(mine[id]), earlier: Boolean(now) && mine[id].every((d) => d.semesterId !== now.semesterId),
    }));
  }, [iid]);
  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  const counted = data.filter((r) => !r.earlier); // earlier semesters stay listed, but the number on top is about now
  const overall = percent(counted.reduce((n, r) => n + r.present, 0), counted.reduce((n, r) => n + r.absent, 0));
  const current = data.find((r) => r.id === open);

  if (current) {
    return (
      <>
        <Button className="mb-3" onClick={() => setOpen(null)}><ArrowLeft size={16} aria-hidden="true" /> All subjects</Button>
        <div className="card">
          <h2>{current.subject}</h2>
          <p className="muted">
            {current.percent === null ? 'No percentage yet' : <Badge kind={current.percent < MIN_ATTENDANCE ? 'bad' : 'ok'}>{current.percent}%</Badge>}{' '}
            {current.present} present · {current.absent} absent · {current.leave} leave
          </p>
          {!current.earlier && <p className="mb-0"><AdviceLine present={current.present} absent={current.absent} /></p>}
        </div>
        <Table
          rows={current.entries}
          empty="No classes recorded for this subject yet."
          columns={[
            { key: 'date', label: 'Date', text: (r) => r.date, render: (r) => longDate(r.date) },
            { key: 'period', label: 'Period' },
            { key: 'status', label: 'Status', text: (r) => STATUS_LOOK[r.status]?.[1] ?? r.status, render: (r) => <Badge kind={STATUS_LOOK[r.status]?.[0]}>{STATUS_LOOK[r.status]?.[1] ?? r.status}</Badge> },
          ]}
        />
      </>
    );
  }

  return (
    <>
      <div className="card"><div className="text-4xl leading-[1.1] font-semibold tracking-[-1px] tabular-nums">{overall === null ? '—' : `${overall}%`}</div><div className="mt-2 text-xs font-medium text-muted">{counted.length < data.length ? 'This semester' : 'Overall'}</div></div>
      {!data.length && <p className="muted">No attendance recorded yet.</p>}
      <div className="mb-[18px] grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
        {data.map((r) => {
          const low = r.percent !== null && r.percent < MIN_ATTENDANCE;
          return (
            <button type="button" key={r.id} className="card group m-0 grid w-full cursor-pointer gap-2.5 text-left font-[inherit] text-ink hover:border-brand" onClick={() => setOpen(r.id)}
              aria-label={`${r.subject}, ${r.percent === null ? 'no percentage yet' : `${r.percent} percent`}. Show date by date`}>
              <span className="flex items-center justify-between gap-2 text-muted group-hover:text-brand"><strong className="text-[15px] text-ink [overflow-wrap:anywhere]">{r.subject}</strong><ChevronRight size={18} aria-hidden="true" /></span>
              <span className={`text-[32px] leading-none font-[650] tracking-[-1px] tabular-nums ${low ? 'text-bad' : 'text-ok'}`}>{r.percent === null ? '—' : `${r.percent}%`}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true"><i className={`block h-full rounded-full ${low ? 'bg-bad' : 'bg-ok'}`} style={{ width: `${r.percent ?? 0}%` }} /></span>
              <span className="muted">{r.present} present · {r.absent} absent · {r.leave} leave</span>
              {r.earlier ? <span className="muted">Earlier semester</span> : <AdviceLine present={r.present} absent={r.absent} />}
            </button>
          );
        })}
      </div>
      <p className="muted">Percentage = present ÷ (present + absent). Leave is not counted. Tap a subject to see each day.</p>
    </>
  );
}
