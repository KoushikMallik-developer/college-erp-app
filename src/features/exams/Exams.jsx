import { useState } from 'react';
import { doc, getCountFromServer, getDoc, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { ROLES, isWardRole, tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { cgpa, checkExam, computeResult, examFrom, gpa, groupByCost, inExam, scaleOf, taughtIn, toCsv, semesterLabels } from '../../lib/calc';
import { byId, chunk, list, namedClasses, openFilter, publishedResults } from '../../lib/data';
import ExamSchedule, { paperTime } from './ExamSchedule';
import { Alert, Badge, Button, Input, Loading, Modal, PageHeader, Select, Table, Textarea, toOptions, downloadCsv, useAction, useAsync, useConfirm, useForm } from '../../components/ui';

export default function Exams() {
  const { role } = useCtx();
  if (isWardRole(role)) return <><PageHeader title={role === ROLES.PARENT ? 'Results' : 'My results'} /><ExamSchedule /><MyResults /></>;
  if (role === ROLES.FACULTY) return <><PageHeader title="Marks entry" /><MarksEntry /></>;
  return <AdminExams />;
}

/* ---------------- admin: exams, subjects, publishing ---------------- */

function AdminExams() {
  const { iid } = useCtx();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState('');
  const { data, loading, error, reload } = useAsync(() => list(query(tcol(iid, 'exams'), orderBy('startDate', 'desc'))), [iid]);
  if (loading) return <Loading />;
  const exam = data?.find((e) => e.id === openId);
  return (
    <>
      <PageHeader title="Exams">
        <Button variant="primary" onClick={() => setCreating(true)}>Create exam</Button>
      </PageHeader>
      <Alert kind="error">{error?.message}</Alert>
      <Table
        rows={data ?? []}
        empty="No exams yet."
        columns={[
          { key: 'name', label: 'Exam' }, { key: 'type', label: 'Type' },
          { key: 'startDate', label: 'From' }, { key: 'endDate', label: 'To' },
          { key: 'status', label: 'Status', render: (e) => <Badge kind={e.status === 'PUBLISHED' ? 'ok' : 'warn'}>{e.status}</Badge> },
        ]}
        actions={(e) => <Button small onClick={() => setOpenId(e.id === openId ? '' : e.id)}>{e.id === openId ? 'Close' : 'Manage'}</Button>}
      />
      {exam && <ExamManager key={exam.id} exam={exam} onChange={reload} />}
      {creating && <ExamForm onClose={(saved) => { setCreating(false); if (saved) reload(); }} />}
    </>
  );
}

// Creates an exam, or edits one. The semester is fixed once created: papers and marks belong to it.
function ExamForm({ exam, onClose }) {
  const { iid, uid } = useCtx();
  const semesters = useAsync(async () => {
    if (exam) return []; // editing shows no semester dropdown
    const open = await openFilter(iid);
    return semesterLabels(open.semesters, byId(open.departments), byId(open.courses)).filter(open);
  }, [iid]);
  const { values, bind } = useForm({ name: exam?.name ?? '', type: exam?.type ?? '', semesterId: '', startDate: exam?.startDate ?? '', endDate: exam?.endDate ?? '' });
  const { busy, error, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (values.endDate < values.startDate) throw new Error('The end date is before the start date.');
      const fields = { name: values.name.trim(), type: values.type.trim(), startDate: values.startDate, endDate: values.endDate, updatedAt: serverTimestamp() };
      const ref = exam ? tdoc(iid, 'exams', exam.id) : doc(tcol(iid, 'exams'));
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, exam ? 'EXAM_UPDATED' : 'EXAM_CREATED', 'exams', ref.id, { name: fields.name });
      if (exam) batch.update(ref, fields);
      else {
        const sem = byId(semesters.data)[values.semesterId];
        batch.set(ref, { ...fields, courseId: sem.courseId, semesterId: sem.id, status: 'DRAFT', createdAt: serverTimestamp() });
      }
      await batch.commit();
      onClose(true);
    });
  };
  return (
    <Modal title={exam ? 'Edit exam' : 'Create exam'} onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Input label="Name" required {...bind('name')} />
          <Input label="Type" hint="e.g. Mid-term, Final" required {...bind('type')} />
          {!exam && <Select label="Semester" required options={toOptions(semesters.data ?? [], 'label')} {...bind('semesterId')} />}
          <Input label="Start date" type="date" required {...bind('startDate')} />
          <Input label="End date" type="date" required {...bind('endDate')} />
        </div>
        <div className="row mt-3">
          <Button variant="primary" type="submit" disabled={busy}>{exam ? 'Save' : 'Create'}</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

// Opening the screen reads counts only. Loading every marks document (about 12,000 for 2000 students x 6 papers)
// on each click would burn the shared daily read quota.
async function loadSummary(iid, exam) {
  const count = async (q) => (await getCountFromServer(q)).data().count;
  const [examSubjects, subjects, semester, active, finished, published, entered] = await Promise.all([
    list(query(tcol(iid, 'examSubjects'), where('examId', '==', exam.id))),
    list(query(tcol(iid, 'subjects'), where('courseId', '==', exam.courseId))),
    getDoc(tdoc(iid, 'semesters', exam.semesterId)),
    count(query(tcol(iid, 'enrollments'), where('semesterId', '==', exam.semesterId), where('status', '==', 'ACTIVE'))),
    count(query(tcol(iid, 'enrollments'), where('semesterId', '==', exam.semesterId), where('status', '==', 'COMPLETED'), where('updatedAt', '>=', examFrom(exam)))), // as inExam
    count(query(tcol(iid, 'results'), where('examId', '==', exam.id))),
    count(query(tcol(iid, 'studentMarks'), where('examId', '==', exam.id))),
  ]);
  // Only subjects of this exam's department and semester can be papers: nobody teaches the others here.
  const sem = semester.data() ?? {};
  const ofSemester = subjects.filter((s) => taughtIn(s, sem, sem));
  return { examSubjects, subjects: ofSemester, S: byId(ofSemester), students: published || active + finished, entered };
}

// The full read: every enrollment and every marks record. Only when the admin asks, and when publishing.
async function loadExam(iid, exam) {
  const [examSubjects, enrollments, marks, assignments, results] = await Promise.all([
    list(query(tcol(iid, 'examSubjects'), where('examId', '==', exam.id))),
    list(query(tcol(iid, 'enrollments'), where('semesterId', '==', exam.semesterId))),
    list(query(tcol(iid, 'studentMarks'), where('examId', '==', exam.id))),
    list(query(tcol(iid, 'teachingAssignments'), where('semesterId', '==', exam.semesterId))),
    list(query(tcol(iid, 'results'), where('examId', '==', exam.id))),
  ]);
  // Published before and opened again: the students of that time and anyone marked since, not the class that has joined after them.
  const sat = new Set([...results, ...marks].map((r) => r.studentId));
  return { examSubjects, enrollments: enrollments.filter(inExam(exam)).filter((e) => !results.length || sat.has(e.studentId)), marks, assignments, results };
}

function ExamManager({ exam, onChange }) {
  const { iid, uid } = useCtx();
  const draft = exam.status === 'DRAFT';
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState('');
  const { data, loading, error, reload } = useAsync(() => loadSummary(iid, exam), [exam.id, exam.status]);
  const [details, setDetails] = useState(null); // the full check, only after the admin asks for it
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const action = useAction();
  const confirm = useConfirm();

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;

  const chosen = new Set(data.examSubjects.map((x) => x.subjectId));
  const addSubject = async (values) => {
    const s = data.S[values.subjectId];
    const maxMarks = Number(values.maxMarks || s.maxMarks), passMarks = Number(values.passMarks || s.passMarks);
    if (!(maxMarks > 0 && passMarks >= 0 && passMarks <= maxMarks)) throw new Error('Max marks must be more than 0, and pass marks from 0 up to the max marks.');
    if (values.startTime && values.endTime && values.endTime <= values.startTime) throw new Error('The paper must end after it starts.');
    const batch = writeBatch(db);
    audit(batch, { iid, uid }, 'PAPER_ADDED', 'examSubjects', `${exam.id}_${s.id}`, { name: `${s.name} — ${exam.name}` });
    batch.set(tdoc(iid, 'examSubjects', `${exam.id}_${s.id}`), {
      examId: exam.id, subjectId: s.id, subjectName: s.name, maxMarks, passMarks,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      date: values.date || null, startTime: values.startTime || null, endTime: values.endTime || null, room: values.room.trim() || null,
    });
    await batch.commit();
    setDetails(null);
    reload();
  };

  const { gaps, wrongSection, replaced } = details ? checkExam(details) : { gaps: [], wrongSection: [], replaced: [] };
  const resultCount = data.students;
  const expected = data.students * data.examSubjects.length;

  const checkMarks = () => action.run(async () => setDetails(await loadExam(iid, exam)));

  const deleteExam = () =>
    action.run(async () => {
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'EXAM_DELETED', 'exams', exam.id, { name: exam.name });
      batch.delete(tdoc(iid, 'exams', exam.id));
      await batch.commit();
      onChange();
    });

  const askRemovePaper = (es) =>
    action.run(async () => {
      const count = (await getCountFromServer(query(tcol(iid, 'studentMarks'), where('examSubjectId', '==', es.id)))).data().count;
      const warning = count ? ` and the ${count} marks already entered for it` : '';
      confirm.ask({ title: `Remove ${es.subjectName}?`, body: `This removes the paper${warning}. It cannot be undone.`, label: 'Remove paper' }, () => removePaper(es));
    });

  const removePaper = (es) =>
    action.run(async () => {
      // Its marks go too: the paper's id is reused if the subject is added again, which would bring old marks back.
      // Read them fresh: a teacher may have saved more since the question was asked.
      const marks = await list(query(tcol(iid, 'studentMarks'), where('examSubjectId', '==', es.id)));
      const batches = chunk(marks, 450).map((part) => {
        const b = writeBatch(db);
        part.forEach((m) => b.delete(tdoc(iid, 'studentMarks', m.id)));
        return b;
      });
      const last = writeBatch(db);
      last.delete(tdoc(iid, 'examSubjects', es.id));
      batches.push(last);
      // The log entry rides in the first batch, so anything that gets deleted is also logged.
      audit(batches[0], { iid, uid }, 'PAPER_REMOVED', 'examSubjects', es.id, { subject: es.subjectName, marksDeleted: marks.length });
      for (const b of batches) await b.commit();
      setDetails(null);
      reload();
    });

  const publish = () =>
    action.run(async () => {
      // Re-read everything now: a teacher may have corrected marks since this screen loaded.
      const fresh = await loadExam(iid, exam);
      const check = checkExam(fresh);
      if (check.gaps.length || check.wrongSection.length) {
        setDetails(fresh);
        throw new Error(`${check.gaps.length} marks are missing and ${check.wrongSection.length} are in the wrong section. See the list below.`);
      }
      const marksById = check.marksById;
      const results = fresh.enrollments.map((en) => {
        const papers = fresh.examSubjects.map((es) => {
          const m = marksById[`${es.id}_${en.studentId}`];
          return { name: es.subjectName, marks: m.absent ? 0 : m.marks, absent: !!m.absent, maxMarks: es.maxMarks, passMarks: es.passMarks };
        });
        return { en, papers, ...computeResult(papers) };
      });
      // A student who left since the last publish must not keep the old result.
      const keep = new Set(results.map((r) => r.en.studentId));
      const stale = fresh.results.filter((r) => !keep.has(r.studentId));
      for (const part of chunk(stale, 450)) {
        const batch = writeBatch(db);
        part.forEach((r) => batch.delete(tdoc(iid, 'results', r.id)));
        await batch.commit();
      }
      // Draft results first, in chunks. Students cannot see them until the one write below.
      for (const part of chunk(results, 450)) {
        const batch = writeBatch(db);
        part.forEach((r) => batch.set(tdoc(iid, 'results', `${exam.id}_${r.en.studentId}`), {
          examId: exam.id, studentId: r.en.studentId, studentName: r.en.studentName, enrollmentNumber: r.en.enrollmentNumber,
          total: r.total, maxTotal: r.maxTotal, percentage: r.percentage, passed: r.passed, subjects: r.papers,
          computedAt: serverTimestamp(), updatedAt: serverTimestamp(),
        }));
        await batch.commit();
      }
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'RESULTS_PUBLISHED', 'exams', exam.id, { name: exam.name, students: results.length, removed: stale.length || null });
      batch.update(tdoc(iid, 'exams', exam.id), { status: 'PUBLISHED', publishedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await batch.commit();
      onChange();
    }, 'Results published.');

  // Admin clean-up of a stray or wrong marks record while the exam is a draft; the right teacher re-enters it.
  const removeMark = (w) =>
    action.run(async () => {
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'MARKS_RECORD_REMOVED', 'studentMarks', w.id, { student: w.student, paper: w.paper });
      batch.delete(tdoc(iid, 'studentMarks', w.id));
      await batch.commit();
      setDetails(await loadExam(iid, exam));
      reload();
    });

  const unpublish = (reason) =>
    action.run(async () => {
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'RESULTS_UNPUBLISHED', 'exams', exam.id, { name: exam.name, reason });
      batch.update(tdoc(iid, 'exams', exam.id), { status: 'DRAFT', publishedAt: null, updatedAt: serverTimestamp() });
      await batch.commit();
      setReopening(false);
      onChange();
    }, 'Results hidden from students. Marks can be corrected now.');

  const exportCsv = () =>
    action.run(async () => {
      const rows = await list(query(tcol(iid, 'results'), where('examId', '==', exam.id)));
      downloadCsv(`${exam.name}-results.csv`, toCsv([
        ['Enrollment no.', 'Name', 'Total', 'Out of', 'Percentage', 'Result'],
        ...rows.map((r) => [r.enrollmentNumber, r.studentName, r.total, r.maxTotal, r.percentage, r.passed ? 'PASS' : 'FAIL']),
      ]));
    });

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>{exam.name}</h2>
      {draft && (
        <div className="row mb-3">
          <Button small onClick={() => setEditing(true)}>Edit exam</Button>
          <Button small variant="danger" disabled={action.busy || data.examSubjects.length > 0} onClick={() => confirm.ask({ title: `Delete ${exam.name}?`, body: 'The exam is removed for good.', label: 'Delete' }, deleteExam)}>Delete exam</Button>
          {data.examSubjects.length > 0 && <span className="muted">Remove its papers to delete it.</span>}
        </div>
      )}
      {editing && <ExamForm exam={exam} onClose={(saved) => { setEditing(false); if (saved) onChange(); }} />}
      <Alert kind="error">{action.error}</Alert>
      <Alert kind="ok">{action.done}</Alert>
      <h3>Papers</h3>
      <Table
        rows={data.examSubjects}
        empty="No papers yet."
        columns={[{ key: 'subjectName', label: 'Subject' }, { key: 'date', label: 'Date', render: (p) => p.date || '—' }, { key: 'time', label: 'Time', text: paperTime, render: paperTime }, { key: 'room', label: 'Room', render: (p) => p.room || '—' }, { key: 'maxMarks', label: 'Max marks' }, { key: 'passMarks', label: 'Pass marks' }]}
        actions={draft ? (es) => <Button small variant="danger" disabled={action.busy} onClick={() => askRemovePaper(es)}>Remove paper and its marks</Button> : undefined}
      />
      {draft && <div className="row" style={{ margin: '12px 0' }}><Button onClick={() => setAdding(true)}>Add paper</Button></div>}
      <h3>Publishing</h3>
      {draft ? (
        <>
          <p>
            {data.students} students × {data.examSubjects.length} papers: <strong>{data.entered}</strong> of {expected} marks entered.{' '}
            <Button small onClick={checkMarks} disabled={action.busy || !expected}>Check for missing marks</Button>
          </p>
          {!data.students && <p className="muted">Nobody is in this semester. A class that finished it before the exam is not counted.</p>}
          {gaps.length > 0 && (
            <Alert kind="error">
              {gaps.length} marks are missing. Faculty must enter a mark (or mark the student absent) before publishing.
              <ul>{gaps.slice(0, 10).map((g) => <li key={g.id}>{g.student} — {g.paper}</li>)}</ul>
              {gaps.length > 10 && <p>…and {gaps.length - 10} more.</p>}
            </Alert>
          )}
          {wrongSection.length > 0 && (
            <Alert kind="error">
              {wrongSection.length} marks were entered for a different section than the student's enrollment. Remove each
              one; the teacher of that section then enters it again.
              <ul>
                {wrongSection.slice(0, 10).map((w) => (
                  <li key={w.id}>
                    {w.student} — {w.paper}{' '}
                    <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: 'Remove this marks record?', body: `${w.student}, ${w.paper}. The teacher of the right section enters it again.`, label: 'Remove record' }, () => removeMark(w))}>Remove record</Button>
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          {replaced.length > 0 && (
            <Alert kind="info">
              {replaced.length} marks were entered before the teacher of the class changed. They count when you publish, but
              no teacher can change them. To correct one, remove it; the current teacher then enters it again.
              <ul>
                {replaced.map((w) => (
                  <li key={w.id}>
                    {w.student} — {w.paper}: {w.value}{' '}
                    <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: 'Remove this marks record?', body: `${w.student}, ${w.paper}: ${w.value}. The current teacher of the class enters it again.`, label: 'Remove record' }, () => removeMark(w))}>Remove record</Button>
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          <p className="muted">Publishing writes {resultCount} result records, against the shared daily free quota. Avoid doing it on a heavy marks-entry day.</p>
          <Button variant="primary" onClick={() => confirm.ask({ title: 'Publish results?', body: `${resultCount} students will see their results straight away, and marks are locked until you unpublish.`, label: 'Publish', danger: false }, publish)}
            disabled={action.busy || gaps.length > 0 || wrongSection.length > 0 || !data.examSubjects.length || !resultCount || data.entered < expected}>
            {action.busy ? 'Publishing…' : 'Publish results'}
          </Button>
        </>
      ) : (
        <div className="row">
          <Button onClick={exportCsv} disabled={action.busy}>Export results CSV</Button>
          <Button variant="danger" disabled={action.busy} onClick={() => setReopening(true)}>Unpublish to correct marks</Button>
        </div>
      )}
      {confirm.dialog}
      {reopening && (
        <Modal title="Unpublish results?" onClose={() => setReopening(false)}>
          <Alert kind="error">{action.error}</Alert>
          <p>Students stop seeing these results until you publish again. The reason is kept in the audit log.</p>
          <Textarea label="Why are the marks being corrected?" required minLength={5} maxLength={300} value={reason} onChange={setReason} />
          <div className="modal-actions">
            <Button onClick={() => setReopening(false)}>Cancel</Button>
            <Button variant="danger" disabled={action.busy || reason.trim().length < 5} onClick={() => unpublish(reason.trim())}>Unpublish</Button>
          </div>
        </Modal>
      )}
      {adding && <AddPaper subjects={data.subjects.filter((s) => s.status !== 'INACTIVE' && !chosen.has(s.id))} onSave={addSubject} onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddPaper({ subjects, onSave, onClose }) {
  const { values, bind } = useForm({ subjectId: '', maxMarks: '', passMarks: '', date: '', startTime: '', endTime: '', room: '' });
  const { busy, error, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => { await onSave(values); onClose(); });
  };
  return (
    <Modal title="Add paper" onClose={onClose}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Select label="Subject" required options={toOptions(subjects.map((s) => ({ id: s.id, name: s.code ? `${s.name} (${s.code})` : s.name })))} {...bind('subjectId')} />
          <Input label="Max marks" type="number" hint="blank = subject default" {...bind('maxMarks')} />
          <Input label="Pass marks" type="number" hint="blank = subject default" {...bind('passMarks')} />
          <Input label="Exam date" type="date" hint="optional" {...bind('date')} />
          <Input label="Starts" type="time" hint="optional" {...bind('startTime')} />
          <Input label="Ends" type="time" hint="optional" {...bind('endTime')} />
          <Input label="Room" hint="optional" {...bind('room')} />
        </div>
        <div className="row">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add paper'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- faculty: marks entry ---------------- */

function MarksEntry() {
  const { iid, uid, profile } = useCtx();
  const [examId, setExamId] = useState('');
  const [pickId, setPickId] = useState('');
  const base = useAsync(async () => {
    const [exams, assignments] = await Promise.all([
      list(query(tcol(iid, 'exams'), where('status', '==', 'DRAFT'))),
      list(query(tcol(iid, 'teachingAssignments'), where('facultyId', '==', profile.facultyId), where('active', '==', true))),
    ]);
    return { exams, assignments: await namedClasses(iid, assignments) };
  }, [iid]);
  const papers = useAsync(
    () => (examId ? list(query(tcol(iid, 'examSubjects'), where('examId', '==', examId))) : Promise.resolve([])),
    [iid, examId],
  );
  if (base.loading) return <Loading />;
  if (base.error) return <Alert kind="error">{base.error.message}</Alert>;
  const exam = base.data.exams.find((e) => e.id === examId);
  // One choice per class: a teacher may teach a paper's subject in several sections.
  const mine = (papers.data ?? []).flatMap((p) => base.data.assignments
    .filter((a) => a.subjectId === p.subjectId && a.semesterId === exam?.semesterId)
    .map((a) => ({ id: `${p.id}|${a.id}`, paper: p, a })));
  const picked = mine.find((m) => m.id === pickId);
  return (
    <>
      <Alert kind="error">{papers.error?.message}</Alert>
      <div className="row mb-3">
        <Select label="Exam (open for marks)" value={examId} onChange={(v) => { setExamId(v); setPickId(''); }} options={toOptions(base.data.exams)} />
        <Select label="Paper" value={pickId} onChange={setPickId} options={mine.map((m) => ({ value: m.id, label: `${m.paper.subjectName} · ${m.a.sectionName ?? 'your class'} (max ${m.paper.maxMarks})` }))} />
      </div>
      {examId && !papers.loading && mine.length === 0 && <Alert kind="info">This exam has no paper for a class you teach.</Alert>}
      {picked && <MarksSheet key={picked.id} exam={exam} paper={picked.paper} a={picked.a} ctx={{ iid, uid }} />}
    </>
  );
}

function MarksSheet({ exam, paper, a, ctx }) {
  const { data, loading, error, reload } = useAsync(async () => {
    const [enrollments, marks] = await Promise.all([
      list(query(tcol(ctx.iid, 'enrollments'), where('semesterId', '==', a.semesterId), where('sectionId', '==', a.sectionId))),
      list(query(tcol(ctx.iid, 'studentMarks'), where('examSubjectId', '==', paper.id), where('enteredBy', '==', ctx.uid))),
    ]);
    return {
      roster: enrollments.filter(inExam(exam)).sort((x, y) => x.enrollmentNumber.localeCompare(y.enrollmentNumber)),
      saved: byId(marks.map((m) => ({ ...m, id: m.studentId }))),
    };
  }, [paper.id, a.id]);
  const [edits, setEdits] = useState({});
  const { busy, error: err, done, run } = useAction();

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  const valueOf = (s) => edits[s.studentId] ?? (data.saved[s.studentId] ? { marks: String(data.saved[s.studentId].marks), absent: !!data.saved[s.studentId].absent } : { marks: '', absent: false });

  const save = () =>
    run(async () => {
      const writes = [];
      for (const s of data.roster) {
        if (!edits[s.studentId]) continue;
        const v = edits[s.studentId];
        const marks = v.absent ? 0 : Number(v.marks);
        if (!v.absent && (v.marks === '' || Number.isNaN(marks) || marks < 0 || marks > paper.maxMarks)) {
          throw new Error(`${s.studentName}: enter marks from 0 to ${paper.maxMarks}, or tick Absent.`);
        }
        const old = data.saved[s.studentId];
        if (old && old.marks === marks && !!old.absent === !!v.absent) continue; // typed and put back: not a correction
        const ref = tdoc(ctx.iid, 'studentMarks', `${paper.id}_${s.studentId}`);
        const shown = (m) => (m.absent ? 'Absent' : m.marks);
        // cost = rule lookups: a new record checks the enrollment (1); a correction checks its audit entry (exists + existsAfter, 2).
        writes.push(old
          ? { cost: 2, run: (b) => {
            const auditId = audit(b, ctx, 'MARKS_EDIT', 'studentMarks', ref.id, { name: s.studentName, paper: `${paper.subjectName} — ${exam.name}`, old: shown(old), new: shown({ marks, absent: v.absent }) });
            b.update(ref, { marks, absent: !!v.absent, updatedAt: serverTimestamp(), auditId });
          } }
          : { cost: 1, run: (b) => b.set(ref, {
            examId: exam.id, examSubjectId: paper.id, assignmentId: a.id, sectionId: a.sectionId, studentId: s.studentId,
            marks, absent: !!v.absent, enteredBy: ctx.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          }) });
      }
      if (!writes.length) throw new Error('Nothing changed.');
      try {
        // The rules allow about 20 lookups per batch and 5 are always used here, so stay at 12.
        for (const group of groupByCost(writes, 12)) {
          const batch = writeBatch(db);
          group.forEach((w) => w.run(batch));
          await batch.commit();
        }
      } catch (e) {
        reload(); // earlier groups are saved
        if (e.code !== 'permission-denied') throw e;
        throw new Error('Not all marks were saved. The results may be published, or the teacher before you entered some of these marks: an admin can remove those under Exams.');
      }
      setEdits({});
      reload();
    }, 'Marks saved.');

  return (
    <div className="card">
      <Alert kind="error">{err}</Alert>
      <Alert kind="ok">{done}</Alert>
      <Table plain
        rows={data.roster.map((s) => ({ ...s, id: s.studentId }))}
        empty="No students in this section."
        columns={[
          { key: 'enrollmentNumber', label: 'Enrollment no.' },
          { key: 'studentName', label: 'Name' },
          { key: 'marks', label: `Marks (max ${paper.maxMarks})`, render: (s) => (
            <input type="number" min="0" max={paper.maxMarks} aria-label={`Marks for ${s.studentName}`} style={{ width: 100 }}
              disabled={valueOf(s).absent} value={valueOf(s).marks}
              onChange={(e) => setEdits({ ...edits, [s.studentId]: { ...valueOf(s), marks: e.target.value } })} />
          ) },
          { key: 'absent', label: 'Absent', render: (s) => (
            <input type="checkbox" aria-label={`${s.studentName} absent`} className="min-h-5 w-5" checked={valueOf(s).absent}
              onChange={(e) => setEdits({ ...edits, [s.studentId]: { ...valueOf(s), absent: e.target.checked } })} />
          ) },
        ]}
      />
      <div className="row mt-3">
        <Button variant="primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save marks'}</Button>
      </div>
    </div>
  );
}

/* ---------------- student: published results ---------------- */

function MyResults() {
  const { iid, profile, institution } = useCtx();
  const scale = scaleOf(institution);
  const { data, loading, error } = useAsync(() => publishedResults(iid, profile.studentId), [iid]);
  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  if (!data.length) return <Alert kind="info">No results have been published yet.</Alert>;
  return (
    <>
      <div className="row"><Button onClick={() => window.print()}>Print / save as PDF</Button></div>
      {data.length > 1 && <p className="mt-3 mb-0 text-[15px]">CGPA <strong className="text-lg">{cgpa(data, scale)?.toFixed(2)}</strong> <span className="muted">across {data.length} exams</span></p>}
      {data.map((r) => (
        <div className="card" key={r.id} style={{ marginTop: 12 }}>
          <h2>{r.exam.name}</h2>
          <p>
            <strong>{r.total} / {r.maxTotal}</strong> · {r.percentage}% · <Badge kind={r.passed ? 'ok' : 'bad'}>{r.passed ? 'PASS' : 'FAIL'}</Badge> · SGPA <strong>{gpa(r.subjects, scale)?.toFixed(2)}</strong>
          </p>
          <Table
            rows={r.subjects.map((s, i) => ({ ...s, id: i }))}
            columns={[
              { key: 'name', label: 'Subject' },
              { key: 'marks', label: 'Marks', render: (s) => (s.absent ? 'Absent' : s.marks) },
              { key: 'maxMarks', label: 'Max' }, { key: 'passMarks', label: 'Pass' },
            ]}
          />
        </div>
      ))}
    </>
  );
}
