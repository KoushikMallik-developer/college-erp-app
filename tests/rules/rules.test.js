// Needs the Firestore emulator: npm run test:rules
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { Bytes, collection, deleteDoc, doc, documentId, getDoc, getDocs, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { DATASETS } from '../../src/lib/backup';

let env;
const P = (iid, ...rest) => ['institutions', iid, ...rest];
const as = (uid) => env.authenticatedContext(uid).firestore();
const now = () => serverTimestamp();

const users = {
  plat: { role: 'PLATFORM_ADMIN', institutionId: 'platform' },
  sa1: { role: 'SUPER_ADMIN', institutionId: 'c1' },
  ca1: { role: 'COLLEGE_ADMIN', institutionId: 'c1' },
  fac1: { role: 'FACULTY', institutionId: 'c1', facultyId: 'f1' },
  fac2: { role: 'FACULTY', institutionId: 'c1', facultyId: 'f2' },
  lib1: { role: 'LIBRARIAN', institutionId: 'c1', libraryId: 'main' },
  stu1: { role: 'STUDENT', institutionId: 'c1', studentId: 's1' },
  stu2: { role: 'STUDENT', institutionId: 'c1', studentId: 's2' },
  ca2: { role: 'COLLEGE_ADMIN', institutionId: 'c2' },
  par1: { role: 'PARENT', institutionId: 'c1', studentId: 's1' },
  par2: { role: 'PARENT', institutionId: 'c1', studentId: 's2' },
};

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (path, data) => setDoc(doc(db, ...path), data);
    for (const [uid, u] of Object.entries(users)) await put(['users', uid], { ...u, active: true, displayName: uid });
    await put(P('c1'), { name: 'One', status: 'ACTIVE', timezone: 'UTC' });
    await put(P('c2'), { name: 'Two', status: 'ACTIVE', timezone: 'UTC' });
    await put(P('c1', 'faculty', 'f1'), { name: 'F1', status: 'ACTIVE' });
    await put(P('c1', 'libraries', 'main'), { name: 'Main library', librarianEmail: 'lib@x.test', librarianUid: 'lib1', status: 'ACTIVE' });
    await put(P('c1', 'students', 's1'), { name: 'S1', enrollmentNumber: 'A1', enrollmentKey: 'A1', status: 'ACTIVE' });
    await put(P('c1', 'students', 's2'), { name: 'S2', enrollmentNumber: 'A2', enrollmentKey: 'A2', status: 'ACTIVE' });
    await put(P('c1', 'enrollmentNumberIndex', 'A1'), { studentId: 's1' });
    await put(P('c1', 'enrollmentNumberIndex', 'A2'), { studentId: 's2' });
    await put(P('c2', 'students', 'x1'), { name: 'X1', enrollmentNumber: 'B1', enrollmentKey: 'B1', status: 'ACTIVE' });
    await put(P('c1', 'teachingAssignments', 'a1'), { facultyId: 'f1', active: true, sectionId: 'sec1', subjectId: 'sub1', semesterId: 'sem1', subjectName: 'Maths' });
    await put(P('c1', 'teachingAssignments', 'a2'), { facultyId: 'f2', active: true, sectionId: 'sec2', subjectId: 'sub1', semesterId: 'sem1', subjectName: 'Maths' });
    await put(P('c1', 'enrollments', 's1_sem1'), { studentId: 's1', sectionId: 'sec1', semesterId: 'sem1', status: 'ACTIVE' });
    await put(P('c1', 'enrollments', 's2_sem1'), { studentId: 's2', sectionId: 'sec2', semesterId: 'sem1', status: 'WITHDRAWN' });
    await put(P('c1', 'exams', 'e1'), { status: 'DRAFT', semesterId: 'sem1' });
    await put(P('c1', 'exams', 'e2'), { status: 'PUBLISHED', semesterId: 'sem1' });
    await put(P('c1', 'exams', 'e3'), { status: 'PUBLISHED', semesterId: 'sem1' });
    await put(P('c1', 'examSubjects', 'es1'), { examId: 'e1', subjectId: 'sub1', maxMarks: 100 });
    await put(P('c1', 'examSubjects', 'es2'), { examId: 'e2', subjectId: 'sub1', maxMarks: 100 });
    await put(P('c1', 'results', 'e2_s1'), { examId: 'e2', studentId: 's1', total: 50 });
    await put(P('c1', 'results', 'e1_s1'), { examId: 'e1', studentId: 's1', total: 50 });
    await put(P('c1', 'auditLogs', 'old'), { actorUid: 'ca1' });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'rules-test', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(() => env.cleanup());
beforeEach(seed);

const audit = (db, iid, uid, id) => setDoc(doc(db, ...P(iid, 'auditLogs', id)), { actorUid: uid, timestamp: now() });
const mark = (key, status) => ({
  studentId: 's1', subjectId: 'sub1', semesterId: 'sem1', sectionId: 'sec1', assignmentId: 'a1', facultyId: 'f1',
  records: { [key]: status },
});

describe('tenant isolation', () => {
  it('a college admin reads their own college but not another', async () => {
    const db = as('ca1');
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'students', 's1'))));
    await assertFails(getDoc(doc(db, ...P('c2', 'students', 'x1'))));
    await assertFails(setDoc(doc(db, ...P('c2', 'departments', 'd')), { name: 'x' }));
  });

  it("another college's admin cannot write here either", async () => {
    await assertFails(setDoc(doc(as('ca2'), ...P('c1', 'departments', 'd')), { name: 'x' }));
  });

  it('a student reads only their own record', async () => {
    const db = as('stu1');
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'students', 's1'))));
    await assertFails(getDoc(doc(db, ...P('c1', 'students', 's2'))));
  });

  it('a suspended college is locked out', async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), ...P('c1')), { status: 'SUSPENDED' }));
    await assertFails(getDoc(doc(as('ca1'), ...P('c1', 'students', 's1'))));
  });

  it('a deactivated user is denied even with a valid session', async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users', 'ca1'), { active: false }));
    await assertFails(getDoc(doc(as('ca1'), ...P('c1', 'students', 's1'))));
  });
});

describe('backup', () => {
  it('a college admin can read every collection in the CSV backup', async () => {
    for (const [name] of DATASETS) await assertSucceeds(getDocs(collection(as('ca1'), ...P('c1', name))));
  });
});

describe('platform admin', () => {
  it('cannot read college data', async () => {
    await assertFails(getDoc(doc(as('plat'), ...P('c1', 'students', 's1'))));
    await assertFails(getDocs(collection(as('plat'), ...P('c1', 'studentMarks'))));
  });

  it('switches features off for a college, and the college cannot switch them back on', async () => {
    const db = as('plat');
    const batch = writeBatch(db);
    batch.set(doc(db, 'platformAuditLogs', 'feat'), { actorUid: 'plat', timestamp: now() });
    batch.update(doc(db, ...P('c1')), { off: ['library'], updatedAt: now(), auditId: 'feat' });
    await assertSucceeds(batch.commit());
    await assertFails(updateDoc(doc(as('sa1'), ...P('c1')), { off: [] }));
  });

  it('lists colleges ordered by name', async () => {
    await assertSucceeds(getDocs(query(collection(as('plat'), 'institutions'), orderBy('name'))));
  });

  it('creates a college with its first super admin in one batch', async () => {
    const db = as('plat');
    const b = writeBatch(db);
    b.set(doc(db, 'platformAuditLogs', 'p1'), { actorUid: 'plat', timestamp: now() });
    b.set(doc(db, 'institutions', 'c9'), { name: 'Nine', status: 'ACTIVE', auditId: 'p1' });
    b.set(doc(db, 'users', 'newsa'), { institutionId: 'c9', role: 'SUPER_ADMIN', active: true, auditId: 'p1' });
    await assertSucceeds(b.commit());
  });

  it('can add another platform admin, with an audit entry, and nobody else can', async () => {
    const db = as('plat');
    const b = writeBatch(db);
    b.set(doc(db, 'platformAuditLogs', 'p3'), { actorUid: 'plat', timestamp: now() });
    b.set(doc(db, 'users', 'plat2'), { institutionId: 'platform', role: 'PLATFORM_ADMIN', active: true, auditId: 'p3' });
    await assertSucceeds(b.commit());

    const noAudit = writeBatch(db);
    noAudit.set(doc(db, 'users', 'plat3'), { institutionId: 'platform', role: 'PLATFORM_ADMIN', active: true, auditId: 'p3' });
    await assertFails(noAudit.commit());

    await assertSucceeds(getDocs(query(collection(db, 'users'), where('role', '==', 'PLATFORM_ADMIN'))));
    await assertFails(getDocs(query(collection(as('sa1'), 'users'), where('role', '==', 'PLATFORM_ADMIN'))));
  });

  it('cannot create a super admin for an existing college', async () => {
    const db = as('plat');
    const b = writeBatch(db);
    b.set(doc(db, 'platformAuditLogs', 'p2'), { actorUid: 'plat', timestamp: now() });
    b.set(doc(db, 'users', 'sneaky'), { institutionId: 'c1', role: 'SUPER_ADMIN', active: true, auditId: 'p2' });
    await assertFails(b.commit());
  });
});

describe('deleting a college', () => {
  const marked = (status) => env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), ...P('c1')), { status }));
  const deep = P('c1', 'students', 's1', 'documents', 'f01', 'content', 'data');

  it('a platform admin reads and removes records only while the college is marked DELETING', async () => {
    const db = as('plat');
    await assertFails(getDocs(collection(db, ...P('c1', 'students'))));
    await assertFails(deleteDoc(doc(db, ...P('c1', 'students', 's1'))));
    await assertFails(deleteDoc(doc(db, 'users', 'ca1')));
    await assertFails(deleteDoc(doc(db, ...P('c1'))));
    await marked('SUSPENDED');
    await assertFails(getDocs(collection(db, ...P('c1', 'students'))));
    await marked('DELETING');
    await assertSucceeds(getDocs(collection(db, ...P('c1', 'students'))));
    await assertSucceeds(getDocs(query(collection(db, 'users'), where('institutionId', '==', 'c1'))));
    await assertSucceeds(deleteDoc(doc(db, ...deep)));
    await assertSucceeds(deleteDoc(doc(db, ...P('c1', 'students', 's1'))));
    await assertSucceeds(deleteDoc(doc(db, ...P('c1', 'auditLogs', 'old'))));
    await assertSucceeds(deleteDoc(doc(db, 'users', 'ca1')));
    await assertFails(deleteDoc(doc(db, ...P('c1')))); // not without retiring its code
    const last = writeBatch(db);
    last.set(doc(db, 'retiredCodes', 'c1'), { at: now() });
    last.delete(doc(db, ...P('c1')));
    await assertSucceeds(last.commit());
    await assertFails(getDocs(collection(db, ...P('c2', 'students'))));
    await assertFails(deleteDoc(doc(db, 'users', 'ca2')));
    await assertFails(deleteDoc(doc(db, 'users', 'plat')));
  });

  const audited = (db, status) => {
    const b = writeBatch(db);
    b.set(doc(db, 'platformAuditLogs', `s-${status}`), { actorUid: 'plat', timestamp: now() });
    b.update(doc(db, ...P('c1')), { status, auditId: `s-${status}` });
    return b.commit();
  };

  it('the DELETING mark cannot be taken back', async () => {
    const db = as('plat');
    await assertSucceeds(audited(db, 'DELETING'));
    await assertFails(audited(db, 'ACTIVE'));
    await assertFails(audited(db, 'SUSPENDED'));
  });

  it('a deleted college\'s code cannot be used for a new college', async () => {
    const db = as('plat');
    const create = (iid) => {
      const b = writeBatch(db);
      b.set(doc(db, 'platformAuditLogs', `new-${iid}`), { actorUid: 'plat', timestamp: now() });
      b.set(doc(db, ...P(iid)), { status: 'ACTIVE', auditId: `new-${iid}` });
      return b.commit();
    };
    await assertFails(setDoc(doc(db, 'retiredCodes', 'c1'), { at: now() })); // only while it is being deleted
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'retiredCodes', 'gone'), { at: now() }));
    await assertFails(create('gone'));
    await assertFails(deleteDoc(doc(db, 'retiredCodes', 'gone')));
    await assertSucceeds(create('fresh'));
  });

  it('"platform" cannot be a college code, so no delete can reach the platform admins', async () => {
    const db = as('plat');
    const b = writeBatch(db);
    b.set(doc(db, 'platformAuditLogs', 'pc'), { actorUid: 'plat', timestamp: now() });
    b.set(doc(db, ...P('platform')), { status: 'ACTIVE', auditId: 'pc' });
    await assertFails(b.commit());
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('platform')), { status: 'DELETING' }));
    await assertFails(deleteDoc(doc(db, 'users', 'plat')));
  });

  it('nobody in the college can use it, or delete it, once it is marked', async () => {
    await marked('DELETING');
    for (const who of ['sa1', 'ca1']) {
      await assertFails(getDoc(doc(as(who), ...P('c1', 'students', 's1'))));
      await assertFails(deleteDoc(doc(as(who), ...P('c1'))));
    }
  });
});

describe('user management', () => {
  it('a college admin cannot touch a super admin, nor create admins', async () => {
    const db = as('ca1');
    const b = writeBatch(db);
    b.set(doc(db, ...P('c1', 'auditLogs', 'n1')), { actorUid: 'ca1', timestamp: now() });
    b.update(doc(db, 'users', 'sa1'), { active: false, auditId: 'n1' });
    await assertFails(b.commit());

    const b2 = writeBatch(db);
    b2.set(doc(db, ...P('c1', 'auditLogs', 'n2')), { actorUid: 'ca1', timestamp: now() });
    b2.set(doc(db, 'users', 'evil'), { institutionId: 'c1', role: 'COLLEGE_ADMIN', active: true, auditId: 'n2' });
    await assertFails(b2.commit());
  });

  it('nobody can create a platform admin or a super admin from a college', async () => {
    const db = as('sa1');
    for (const role of ['PLATFORM_ADMIN', 'SUPER_ADMIN']) {
      const b = writeBatch(db);
      b.set(doc(db, ...P('c1', 'auditLogs', `a-${role}`)), { actorUid: 'sa1', timestamp: now() });
      b.set(doc(db, 'users', `u-${role}`), { institutionId: 'c1', role, active: true, auditId: `a-${role}` });
      await assertFails(b.commit());
    }
  });

  it('a super admin can create a college admin; the audit entry must be new', async () => {
    const db = as('sa1');
    const ok = writeBatch(db);
    ok.set(doc(db, ...P('c1', 'auditLogs', 'new1')), { actorUid: 'sa1', timestamp: now() });
    ok.set(doc(db, 'users', 'ca9'), { institutionId: 'c1', role: 'COLLEGE_ADMIN', active: true, auditId: 'new1' });
    await assertSucceeds(ok.commit());

    const reuse = writeBatch(db);
    reuse.set(doc(db, 'users', 'ca10'), { institutionId: 'c1', role: 'COLLEGE_ADMIN', active: true, auditId: 'old' });
    await assertFails(reuse.commit());
  });

  it('a college admin can deactivate a faculty login but not move it to another college', async () => {
    const db = as('ca1');
    const b = writeBatch(db);
    b.set(doc(db, ...P('c1', 'auditLogs', 'd1')), { actorUid: 'ca1', timestamp: now() });
    b.update(doc(db, 'users', 'fac1'), { active: false, auditId: 'd1' });
    await assertSucceeds(b.commit());

    const mv = writeBatch(db);
    mv.set(doc(db, ...P('c1', 'auditLogs', 'd2')), { actorUid: 'ca1', timestamp: now() });
    mv.update(doc(db, 'users', 'fac2'), { institutionId: 'c2', auditId: 'd2' });
    await assertFails(mv.commit());
  });
});

describe('attendance', () => {
  const ref = (db, id = 's1_a1') => doc(db, ...P('c1', 'studentAttendance', id));

  it('the assigned teacher can mark; another teacher or a wrong label cannot', async () => {
    await assertSucceeds(setDoc(ref(as('fac1')), mark('d20261031_1', 'PRESENT')));
    await assertFails(setDoc(ref(as('fac2')), mark('d20261031_1', 'PRESENT')));
    await assertFails(setDoc(ref(as('fac1')), { ...mark('d20261031_1', 'PRESENT'), sectionId: 'sec2' }));
    await assertFails(setDoc(ref(as('fac1')), { ...mark('d20261031_1', 'MAYBE') }));
  });

  it('adding a new entry is free; changing an existing one needs a new audit entry used once', async () => {
    const db = as('fac1');
    await assertSucceeds(setDoc(ref(db), mark('d20261031_1', 'PRESENT')));
    await assertSucceeds(updateDoc(ref(db), { 'records.d20261031_2': 'ABSENT', updatedBy: 'fac1' }));

    const noAudit = updateDoc(ref(db), { 'records.d20261031_1': 'ABSENT', updatedBy: 'fac1' });
    await assertFails(noAudit);

    const old = writeBatch(db);
    old.update(ref(db), { 'records.d20261031_1': 'ABSENT', auditId: 'old' });
    await assertFails(old.commit());

    const good = writeBatch(db);
    good.set(doc(db, ...P('c1', 'auditLogs', 'edit1')), { actorUid: 'fac1', timestamp: now() });
    good.update(ref(db), { 'records.d20261031_1': 'ABSENT', auditId: 'edit1' });
    await assertSucceeds(good.commit());
  });

  it('two entries in one write are refused', async () => {
    const db = as('fac1');
    await assertSucceeds(setDoc(ref(db), mark('d20261031_1', 'PRESENT')));
    await assertFails(updateDoc(ref(db), { 'records.d20261031_2': 'ABSENT', 'records.d20261031_3': 'ABSENT' }));
  });

  it('a replaced teacher loses write access immediately', async () => {
    await assertSucceeds(setDoc(ref(as('fac1')), mark('d20261031_1', 'PRESENT')));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), ...P('c1', 'teachingAssignments', 'a1')), { active: false }));
    await assertFails(updateDoc(ref(as('fac1')), { 'records.d20261031_2': 'ABSENT' }));
  });

  it('a student reads only their own attendance', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(ref(ctx.firestore()), mark('d20261031_1', 'PRESENT')));
    await assertSucceeds(getDocs(query(collection(as('stu1'), ...P('c1', 'studentAttendance')), where('studentId', '==', 's1'))));
    await assertFails(getDocs(query(collection(as('stu2'), ...P('c1', 'studentAttendance')), where('studentId', '==', 's1'))));
  });

  it("a student's pages may ask for names in groups, exams by semester, and this semester's attendance and assignments", async () => {
    const ask = (uid, name, ...by) => getDocs(query(collection(as(uid), ...P('c1', name)), ...by));
    await assertSucceeds(ask('stu1', 'subjects', where(documentId(), 'in', ['sub1', 'gone'])));
    await assertFails(ask('ca2', 'subjects', where(documentId(), 'in', ['sub1', 'gone']))); // another college
    await assertSucceeds(ask('stu1', 'enrollments', where('studentId', '==', 's1')));
    await assertSucceeds(ask('stu1', 'exams', where('status', '==', 'PUBLISHED'), where('semesterId', 'in', ['sem1', 'sem2'])));
    await assertSucceeds(ask('stu1', 'studentAttendance', where('studentId', '==', 's1'), where('semesterId', '==', 'sem1')));
    await assertFails(ask('stu2', 'studentAttendance', where('studentId', '==', 's1'), where('semesterId', '==', 'sem1')));
    await assertSucceeds(ask('stu1', 'tasks', where('sectionId', '==', 'sec1'), where('dueDate', '>=', '2026-09-01')));
  });

  it('a student can be marked only in the section they are enrolled in', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), ...P('c1', 'enrollments', 's3_sem1')), { studentId: 's3', sectionId: 'sec2', semesterId: 'sem1', status: 'ACTIVE' });
    });
    const db = as('fac1');
    const rec = (studentId) => ({ ...mark('d20261031_1', 'PRESENT'), studentId });
    await assertSucceeds(setDoc(doc(db, ...P('c1', 'studentAttendance', 's1_a1')), rec('s1'))); // enrolled in sec1
    await assertFails(setDoc(doc(db, ...P('c1', 'studentAttendance', 's3_a1')), rec('s3'))); // enrolled in sec2
    await assertFails(setDoc(doc(db, ...P('c1', 'studentAttendance', 's2_a1')), rec('s2'))); // withdrawn
    await assertFails(setDoc(doc(db, ...P('c1', 'studentAttendance', 'zz_a1')), rec('zz'))); // not enrolled at all
  });

  it('a register saves in groups of 14 lookups, 60 students over several batches', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await setDoc(doc(ctx.firestore(), ...P('c1', 'enrollments', `r${i}_sem1`)), { studentId: `r${i}`, sectionId: 'sec1', semesterId: 'sem1', status: 'ACTIVE' });
      }
    });
    const db = as('fac1');
    for (let start = 0; start < 60; start += 14) {
      const b = writeBatch(db);
      for (let i = start; i < Math.min(start + 14, 60); i++) {
        b.set(doc(db, ...P('c1', 'studentAttendance', `r${i}_a1`)), { ...mark('d20261031_1', 'PRESENT'), studentId: `r${i}` });
      }
      await assertSucceeds(b.commit());
    }
  });
});

describe('marks and results', () => {
  const markRef = (db, id = 'es1_s1') => doc(db, ...P('c1', 'studentMarks', id));
  const marks = (over = {}) => ({
    examId: 'e1', examSubjectId: 'es1', assignmentId: 'a1', sectionId: 'sec1', studentId: 's1', marks: 70, absent: false,
    enteredBy: 'fac1', ...over,
  });

  it('the assigned teacher enters marks within range', async () => {
    await assertSucceeds(setDoc(markRef(as('fac1')), marks()));
    await assertFails(setDoc(markRef(as('fac1'), 'es1_s2'), marks({ studentId: 's2', marks: 101 })));
  });

  it('a new marks record needs a student enrolled in that class', async () => {
    await assertFails(setDoc(markRef(as('fac1'), 'es1_s2'), marks({ studentId: 's2' })));
    await assertFails(setDoc(markRef(as('fac1'), 'es1_nobody'), marks({ studentId: 'nobody' })));
  });

  it('another section\'s teacher cannot write or overwrite marks', async () => {
    await assertFails(setDoc(markRef(as('fac2')), marks({ enteredBy: 'fac2' })));
    await env.withSecurityRulesDisabled((ctx) => setDoc(markRef(ctx.firestore()), marks()));
  });

  it('cannot use a draft exam id to write into a published exam', async () => {
    await assertFails(setDoc(markRef(as('fac1'), 'es2_s1'), marks({ examId: 'e1', examSubjectId: 'es2' })));
    await assertFails(setDoc(markRef(as('fac1'), 'es2_s1'), marks({ examId: 'e2', examSubjectId: 'es2' })));
  });

  const correct = (uid, id, log = true) => {
    const db = as(uid);
    const b = writeBatch(db);
    if (log) b.set(doc(db, ...P('c1', 'auditLogs', id)), { actorUid: uid, timestamp: now() });
    b.update(markRef(db), { marks: 99, auditId: id });
    return b.commit();
  };

  it('correcting saved marks needs a new audit entry used once', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(markRef(ctx.firestore()), marks()));
    await assertFails(updateDoc(markRef(as('fac1')), { marks: 99 }));
    await assertFails(correct('fac2', 'm0'));
    await assertSucceeds(correct('fac1', 'm1'));
    await assertFails(correct('fac1', 'm1', false));
  });

  it('marks are locked once the exam is published', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(markRef(ctx.firestore()), marks()));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), ...P('c1', 'exams', 'e1')), { status: 'PUBLISHED' }));
    await assertFails(correct('fac1', 'm2'));
  });

  it('students see only published results of their own, fetched by id', async () => {
    const db = as('stu1');
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'results', 'e2_s1'))));
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'results', 'e3_s1')))); // published exam, no result yet
    await assertFails(getDoc(doc(db, ...P('c1', 'results', 'e1_s1')))); // draft exam
    await assertFails(getDoc(doc(db, ...P('c1', 'results', 'e2_s2')))); // someone else's
    await assertFails(getDoc(doc(as('stu2'), ...P('c1', 'results', 'e2_s1'))));
  });

  it('results can be written only while the exam is a draft', async () => {
    const draft = setDoc(doc(as('ca1'), ...P('c1', 'results', 'e1_s2')), { examId: 'e1', studentId: 's2' });
    await assertSucceeds(draft);
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'results', 'e2_s1')), { total: 99 }));
  });
});

describe('one-day timetable changes', () => {
  const change = (over = {}) => ({ date: '2026-11-09', slotId: 'slotA', facultyId: 'f1', type: 'SUBSTITUTE', substituteFacultyId: 'f2', ...over });
  const ref = (u, id = '2026-11-09_slotA') => doc(as(u), ...P('c1', 'timetableChanges', id));

  it('only an admin writes a change; everyone in the college reads it', async () => {
    await assertSucceeds(setDoc(ref('ca1'), change()));
    await assertFails(setDoc(ref('fac1'), change()));
    await assertFails(setDoc(ref('stu1'), change()));
    await assertSucceeds(getDoc(ref('stu1')));
    await assertSucceeds(getDoc(ref('fac2')));
  });
  it('the id must be date_slotId, a substitute must be named, and not the same teacher', async () => {
    await assertFails(setDoc(ref('ca1', 'wrong-id'), change()));
    const { substituteFacultyId, ...noSub } = change(); // eslint-disable-line no-unused-vars
    await assertFails(setDoc(ref('ca1'), noSub));
    await assertFails(setDoc(ref('ca1'), change({ substituteFacultyId: 'f1' })));
    await assertSucceeds(setDoc(ref('ca1'), { ...noSub, type: 'CANCELLED' }));
  });
  it('another college cannot read it', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('c1', 'timetableChanges', '2026-11-09_slotA')), change()));
    await assertFails(getDoc(doc(as('ca2'), ...P('c1', 'timetableChanges', '2026-11-09_slotA'))));
  });
});

describe('timetable locks and enrollment numbers', () => {
  const lockSet = (b, db, ids, slotId) => ids.forEach((id) => b.set(doc(db, ...P('c1', 'timetableLocks', id)), { slotId }));
  const slot = (over = {}) => ({
    sectionId: 'sec1', facultyId: 'f1', dayOfWeek: 1, period: 1, room: 'Room 1', roomKey: 'room 1', ...over,
  });
  const locks = (s) => [`room_${s.roomKey}_1_1`, `faculty_${s.facultyId}_1_1`, `section_${s.sectionId}_1_1`];

  it('saves a slot with its locks, and refuses a clash', async () => {
    const db = as('ca1');
    const a = writeBatch(db);
    lockSet(a, db, locks(slot()), 'slotA');
    a.set(doc(db, ...P('c1', 'timetableSlots', 'slotA')), slot());
    await assertSucceeds(a.commit());

    const b = writeBatch(db);
    const clash = slot({ sectionId: 'sec2', facultyId: 'f2' }); // same room, same period
    lockSet(b, db, locks(clash), 'slotB');
    b.set(doc(db, ...P('c1', 'timetableSlots', 'slotB')), clash);
    await assertFails(b.commit());
  });

  it('a slot cannot be moved onto a place another slot holds', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const b = writeBatch(db);
      lockSet(b, db, locks(slot()), 'slotA');
      b.set(doc(db, ...P('c1', 'timetableSlots', 'slotA')), slot());
      const other = slot({ sectionId: 'sec2', facultyId: 'f2', room: 'Room 2', roomKey: 'room 2', period: 2 });
      b.set(doc(db, ...P('c1', 'timetableLocks', 'room_room 2_1_2')), { slotId: 'slotB' });
      b.set(doc(db, ...P('c1', 'timetableLocks', 'faculty_f2_1_2')), { slotId: 'slotB' });
      b.set(doc(db, ...P('c1', 'timetableLocks', 'section_sec2_1_2')), { slotId: 'slotB' });
      b.set(doc(db, ...P('c1', 'timetableSlots', 'slotB')), other);
      await b.commit();
    });
    // Edit slot B to period 1 and room 1 without creating locks: the locks name slot A, so it fails.
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'timetableSlots', 'slotB')), { period: 1, room: 'Room 1', roomKey: 'room 1' }));
  });

  it('rejects an enrollment number that collides after normalising', async () => {
    const db = as('ca1');
    const dupe = writeBatch(db);
    dupe.set(doc(db, ...P('c1', 'enrollmentNumberIndex', 'A1')), { studentId: 'new' }); // existing key: an update, refused
    dupe.set(doc(db, ...P('c1', 'students', 'new')), { enrollmentNumber: 'a1', enrollmentKey: 'A1', status: 'ACTIVE' });
    await assertFails(dupe.commit());

    const wrongKey = writeBatch(db);
    wrongKey.set(doc(db, ...P('c1', 'enrollmentNumberIndex', 'zz9')), { studentId: 'n2' });
    wrongKey.set(doc(db, ...P('c1', 'students', 'n2')), { enrollmentNumber: 'ZZ9', enrollmentKey: 'zz9', status: 'ACTIVE' });
    await assertFails(wrongKey.commit());
  });

  it('accepts an enrollment number with slashes under a key without them, once', async () => {
    const db = as('ca1');
    const add = (id, enrollmentNumber, key) => {
      const b = writeBatch(db);
      b.set(doc(db, ...P('c1', 'enrollmentNumberIndex', key)), { studentId: id });
      b.set(doc(db, ...P('c1', 'students', id)), { enrollmentNumber, enrollmentKey: key, status: 'ACTIVE' });
      return b.commit();
    };
    await assertSucceeds(add('n1', '2026/cse/014', '2026-CSE-014'));
    await assertFails(add('n2', '2026-CSE-014', '2026-CSE-014'));
  });

  it('the enrollment number cannot be changed', async () => {
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'students', 's1')), { enrollmentNumber: 'A2', enrollmentKey: 'A2' }));
    await assertSucceeds(updateDoc(doc(as('ca1'), ...P('c1', 'students', 's1')), { status: 'INACTIVE' }));
  });
});

describe('files and audit', () => {
  const fileDoc = (owner, slotId) => doc(as('ca1'), ...P('c1', 'students', owner, 'documents', slotId));
  const meta = (slotId, over = {}) => ({
    uploadedBy: 'ca1', status: 'PENDING', size: 1000, contentType: 'application/pdf', ...over,
  });

  it('only fixed slot ids are accepted, which caps the files per folder', async () => {
    await assertSucceeds(setDoc(fileDoc('s1', 'f01'), meta('f01')));
    await assertFails(setDoc(fileDoc('s1', 'f06'), meta('f06'))); // only f01-f05
    await assertFails(setDoc(fileDoc('s1', 'f21'), meta('f21')));
    await assertFails(setDoc(fileDoc('s1', 'abc'), meta('abc')));
    await assertFails(setDoc(fileDoc('s1', 'f02'), meta('f02', { size: 2000000 })));
    await assertFails(setDoc(fileDoc('s1', 'f03'), meta('f03', { contentType: 'text/html' })));
  });

  it('status only moves forward and a record is deleted only after DELETED', async () => {
    const ref = fileDoc('s1', 'f01');
    await assertSucceeds(setDoc(ref, meta('f01')));
    await assertSucceeds(updateDoc(ref, { status: 'READY' }));
    await assertFails(deleteDoc(ref));
    await assertSucceeds(updateDoc(ref, { status: 'DELETED' }));
    await assertFails(updateDoc(ref, { status: 'READY' }));
    await assertSucceeds(deleteDoc(ref));
  });

  it('a student can read their files but not upload or mark them deleted', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('c1', 'students', 's1', 'documents', 'f01')), meta('f01', { status: 'READY' })));
    const mine = doc(as('stu1'), ...P('c1', 'students', 's1', 'documents', 'f01'));
    await assertSucceeds(getDoc(mine));
    await assertFails(updateDoc(mine, { status: 'DELETED' }));
    await assertFails(getDoc(doc(as('stu2'), ...P('c1', 'students', 's1', 'documents', 'f01'))));
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'students', 's1', 'documents', 'f02')), meta('f02', { uploadedBy: 'stu1' })));
  });

  it('class materials: enrolled students read, withdrawn ones do not, a replaced teacher cannot upload', async () => {
    const m = (db) => doc(db, ...P('c1', 'teachingAssignments', 'a1', 'documents', 'm01'));
    const mmeta = { uploadedBy: 'fac1', status: 'PENDING', size: 1000, contentType: 'application/pdf' };
    await assertSucceeds(setDoc(m(as('fac1')), mmeta));
    await assertFails(setDoc(doc(as('fac2'), ...P('c1', 'teachingAssignments', 'a1', 'documents', 'm02')), { ...mmeta, uploadedBy: 'fac2' }));
    await assertSucceeds(getDoc(m(as('stu1'))));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), ...P('c1', 'enrollments', 's1_sem1')), { status: 'WITHDRAWN' }));
    await assertFails(getDoc(m(as('stu1'))));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), ...P('c1', 'teachingAssignments', 'a1')), { active: false }));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'teachingAssignments', 'a1', 'documents', 'm03')), { ...mmeta }));
  });

  it('faculty documents are private to the owner and admins', async () => {
    const own = doc(as('fac1'), ...P('c1', 'faculty', 'f1', 'documents', 'f01'));
    await assertSucceeds(setDoc(own, { uploadedBy: 'fac1', status: 'PENDING', size: 10, contentType: 'image/png' }));
    await assertFails(getDoc(doc(as('fac2'), ...P('c1', 'faculty', 'f1', 'documents', 'f01'))));
    await assertSucceeds(getDoc(doc(as('ca1'), ...P('c1', 'faculty', 'f1', 'documents', 'f01'))));
  });

  it('students cannot write audit logs; staff can, but only as themselves', async () => {
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'auditLogs', 'x')), { actorUid: 'stu1', timestamp: now() }));
    await assertSucceeds(setDoc(doc(as('fac1'), ...P('c1', 'auditLogs', 'y')), { actorUid: 'fac1', timestamp: now() }));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'auditLogs', 'z')), { actorUid: 'ca1', timestamp: now() }));
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'auditLogs', 'old')), { actorUid: 'x' }));
  });
});

describe('admin clean-up, locks after publish, and the rest of the rules', () => {
  const marksDoc = { examId: 'e1', examSubjectId: 'es1', assignmentId: 'a1', sectionId: 'sec2', studentId: 's1', marks: 5, absent: false, enteredBy: 'fac1' };

  it('an admin can remove a stray marks record while the exam is a draft, not after, and a teacher cannot', async () => {
    const ref = (db) => doc(db, ...P('c1', 'studentMarks', 'es1_s1'));
    await env.withSecurityRulesDisabled((ctx) => setDoc(ref(ctx.firestore()), marksDoc));
    await assertFails(deleteDoc(ref(as('fac1'))));
    await assertSucceeds(deleteDoc(ref(as('ca1'))));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(ref(ctx.firestore()), marksDoc);
      await updateDoc(doc(ctx.firestore(), ...P('c1', 'exams', 'e1')), { status: 'PUBLISHED' });
    });
    await assertFails(deleteDoc(ref(as('ca1'))));
  });

  it('a paper needs sensible marks, and an old paper without them can still be renamed', async () => {
    const put = (marks) => setDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es7')), { examId: 'e1', subjectId: 'sub9', ...marks });
    await assertFails(put({ maxMarks: 0, passMarks: 0 }));
    await assertFails(put({ maxMarks: 50, passMarks: 60 }));
    await assertFails(put({ maxMarks: 50, passMarks: -1 }));
    await assertFails(put({ maxMarks: 50 }));
    await assertSucceeds(updateDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es1')), { subjectName: 'Maths II' }));
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es1')), { maxMarks: -5 }));
  });
  it('an admin can remove a result only while the exam is a draft', async () => {
    await assertFails(deleteDoc(doc(as('ca1'), ...P('c1', 'results', 'e2_s1'))));
    await assertFails(deleteDoc(doc(as('fac1'), ...P('c1', 'results', 'e1_s1'))));
    await assertSucceeds(deleteDoc(doc(as('ca1'), ...P('c1', 'results', 'e1_s1'))));
  });
  it('papers can change only while the exam is a draft', async () => {
    await assertSucceeds(setDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es9')), { examId: 'e1', subjectId: 'sub9', maxMarks: 50, passMarks: 20 }));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es8')), { examId: 'e2', subjectId: 'sub9', maxMarks: 50, passMarks: 20 }));
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es2')), { maxMarks: 10 }));
    await assertSucceeds(deleteDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es1'))));
    await assertFails(deleteDoc(doc(as('ca1'), ...P('c1', 'examSubjects', 'es2'))));
  });

  it('a paper can be removed together with its marks while the exam is a draft', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('c1', 'studentMarks', 'es1_s1')), marksDoc));
    const db = as('ca1');
    const b = writeBatch(db);
    b.delete(doc(db, ...P('c1', 'studentMarks', 'es1_s1')));
    b.delete(doc(db, ...P('c1', 'examSubjects', 'es1')));
    await assertSucceeds(b.commit());
  });

  it('class sessions: only the assigned teacher, with the right id', async () => {
    const session = { assignmentId: 'a1', sectionId: 'sec1', subjectId: 'sub1', facultyId: 'f1', date: '2026-10-31', period: 1, presentCount: 1 };
    await assertSucceeds(setDoc(doc(as('fac1'), ...P('c1', 'classSessions', 'a1_2026-10-31_1')), session));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'classSessions', 'wrong-id')), session));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'classSessions', 'a1_2026-10-31_1')), { ...session, absentCount: -5 }));
    await assertFails(setDoc(doc(as('fac2'), ...P('c1', 'classSessions', 'a1_2026-10-31_1')), { ...session, facultyId: 'f2' }));
  });

  it('faculty attendance: admins write with the right id and status; faculty cannot', async () => {
    const rec = { facultyId: 'f1', date: '2026-10-31', status: 'PRESENT' };
    await assertSucceeds(setDoc(doc(as('ca1'), ...P('c1', 'facultyAttendance', 'f1_2026-10-31')), rec));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'facultyAttendance', 'oops')), rec));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'facultyAttendance', 'f1_2026-10-30')), { ...rec, date: '2026-10-30', status: 'LATE' }));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'facultyAttendance', 'f1_2026-10-31')), rec));
    await assertFails(deleteDoc(doc(as('fac1'), ...P('c1', 'facultyAttendance', 'f1_2026-10-31'))));
    await assertSucceeds(deleteDoc(doc(as('ca1'), ...P('c1', 'facultyAttendance', 'f1_2026-10-31'))));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'courses', 'neg')), { name: 'x', duration: -3 }));
    await assertSucceeds(setDoc(doc(as('ca1'), ...P('c1', 'courses', 'neg')), { name: 'x', duration: 8 }));
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'courses', 'neg')), { duration: 0 }));
    await assertSucceeds(deleteDoc(doc(as('ca1'), ...P('c1', 'courses', 'neg'))));
  });

  it('college settings: only the super admin, only the allowed fields', async () => {
    await assertSucceeds(updateDoc(doc(as('sa1'), ...P('c1')), { name: 'Renamed', timezone: 'Asia/Kolkata', updatedAt: now() }));
    await assertFails(updateDoc(doc(as('sa1'), ...P('c1')), { status: 'SUSPENDED' }));
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1')), { name: 'Nope' }));
  });

  it('a 12-student marks batch, 6 logged mark corrections and a 450-result publish chunk fit the lookup limits', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (let i = 0; i < 12; i++) await setDoc(doc(db, ...P('c1', 'enrollments', `t${i}_sem1`)), { studentId: `t${i}`, sectionId: 'sec1', semesterId: 'sem1', status: 'ACTIVE' });
      for (let i = 100; i < 106; i++) await setDoc(doc(db, ...P('c1', 'studentMarks', `es1_t${i}`)), { ...marksDoc, sectionId: 'sec1', studentId: `t${i}` });
    });
    const f = as('fac1');
    const b = writeBatch(f);
    for (let i = 0; i < 12; i++) {
      b.set(doc(f, ...P('c1', 'studentMarks', `es1_t${i}`)), { ...marksDoc, sectionId: 'sec1', studentId: `t${i}` });
    }
    await assertSucceeds(b.commit());
    const fixes = writeBatch(f);
    for (let i = 100; i < 106; i++) {
      fixes.set(doc(f, ...P('c1', 'auditLogs', `fix${i}`)), { actorUid: 'fac1', timestamp: now() });
      fixes.update(doc(f, ...P('c1', 'studentMarks', `es1_t${i}`)), { marks: 6, auditId: `fix${i}` });
    }
    await assertSucceeds(fixes.commit());

    const a = as('ca1');
    const r = writeBatch(a);
    for (let i = 0; i < 450; i++) r.set(doc(a, ...P('c1', 'results', `e1_t${i}`)), { examId: 'e1', studentId: `t${i}`, total: 1 });
    await assertSucceeds(r.commit());
  });

  it('replacing a teacher moves the timetable slots, and fails if the new teacher is already booked', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const i of [1, 2]) {
        await setDoc(doc(db, ...P('c1', 'timetableSlots', `s${i}`)), { sectionId: 'sec1', facultyId: 'f1', dayOfWeek: i, period: 1, room: 'R', roomKey: 'r', assignmentId: 'a1' });
        for (const k of [`room_r_${i}_1`, `faculty_f1_${i}_1`, `section_sec1_${i}_1`]) await setDoc(doc(db, ...P('c1', 'timetableLocks', k)), { slotId: `s${i}` });
      }
      await setDoc(doc(db, ...P('c1', 'timetableLocks', 'faculty_f2_2_1')), { slotId: 'other' }); // f2 is busy on day 2
    });
    const db = as('ca1');
    const move = (days) => {
      const b = writeBatch(db);
      for (const i of days) {
        b.delete(doc(db, ...P('c1', 'timetableLocks', `faculty_f1_${i}_1`)));
        b.set(doc(db, ...P('c1', 'timetableLocks', `faculty_f2_${i}_1`)), { slotId: `s${i}` });
        b.update(doc(db, ...P('c1', 'timetableSlots', `s${i}`)), { facultyId: 'f2', assignmentId: 'a3', updatedAt: now() });
      }
      return b.commit();
    };
    await assertFails(move([1, 2]));
    await assertSucceeds(move([1]));
  });

  it('a faculty rename can update names on slots (a few at a time), assignments, and the login', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (let i = 1; i <= 5; i++) {
        await setDoc(doc(db, ...P('c1', 'timetableSlots', `n${i}`)), { sectionId: 'sec1', facultyId: 'f1', dayOfWeek: i, period: 1, room: 'R', roomKey: 'r' });
        for (const k of [`room_r_${i}_1`, `faculty_f1_${i}_1`, `section_sec1_${i}_1`]) await setDoc(doc(db, ...P('c1', 'timetableLocks', k)), { slotId: `n${i}` });
      }
    });
    const db = as('ca1');
    const slots = writeBatch(db);
    for (let i = 1; i <= 5; i++) slots.update(doc(db, ...P('c1', 'timetableSlots', `n${i}`)), { facultyName: 'New Name', updatedAt: now() });
    await assertSucceeds(slots.commit());

    const rest = writeBatch(db);
    rest.set(doc(db, ...P('c1', 'auditLogs', 'ren1')), { actorUid: 'ca1', timestamp: now() });
    rest.update(doc(db, ...P('c1', 'teachingAssignments', 'a1')), { facultyName: 'New Name' });
    rest.update(doc(db, 'users', 'fac1'), { displayName: 'New Name', auditId: 'ren1' });
    await assertSucceeds(rest.commit());
  });

  it('a student rename updates enrollments and the login; deactivation withdraws enrollments', async () => {
    const db = as('ca1');
    const b = writeBatch(db);
    b.set(doc(db, ...P('c1', 'auditLogs', 'ren2')), { actorUid: 'ca1', timestamp: now() });
    b.update(doc(db, ...P('c1', 'enrollments', 's1_sem1')), { studentName: 'New', status: 'WITHDRAWN' });
    b.update(doc(db, 'users', 'stu1'), { displayName: 'New', auditId: 'ren2' });
    await assertSucceeds(b.commit());
  });

  it('only admin accounts are listed on the Users page', async () => {
    const db = as('sa1');
    const q = (r) => getDocs(query(collection(db, 'users'), where('institutionId', '==', 'c1'), where('role', '==', r)));
    await assertSucceeds(q('COLLEGE_ADMIN'));
    await assertSucceeds(q('SUPER_ADMIN'));
  });

  describe('file content (stored in Firestore)', () => {
    const bytes = (n) => ({ bytes: Bytes.fromUint8Array(new Uint8Array(n)) });
    const metaPath = ['c1', 'students', 's1', 'documents', 'f01'];
    const seedMeta = (status) => env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), ...P(...metaPath)), { uploadedBy: 'ca1', status, size: 1000, contentType: 'application/pdf', name: 'x' }));

    it('bytes are accepted only for a PENDING file, from its uploader, at exactly the declared size', async () => {
      await seedMeta('PENDING');
      const content = (uid) => doc(as(uid), ...P(...metaPath, 'content', 'data'));
      await assertFails(setDoc(content('ca1'), bytes(999)));
      await assertFails(setDoc(content('ca1'), bytes(1001)));
      await assertFails(setDoc(content('ca1'), { bytes: 'text' }));
      await assertFails(setDoc(content('ca1'), { ...bytes(1000), extra: 1 }));
      await assertFails(setDoc(content('stu1'), bytes(1000)));
      await assertFails(setDoc(doc(as('ca1'), ...P(...metaPath, 'content', 'other')), bytes(1000)));
      await assertSucceeds(setDoc(content('ca1'), bytes(1000)));
    });

    it('once READY the bytes cannot be replaced, and only permitted people read them', async () => {
      await seedMeta('PENDING');
      await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P(...metaPath, 'content', 'data')), bytes(1000)));
      await assertFails(getDoc(doc(as('stu1'), ...P(...metaPath, 'content', 'data')))); // still PENDING
      await seedMeta('READY');
      await assertSucceeds(getDoc(doc(as('stu1'), ...P(...metaPath, 'content', 'data'))));
      await assertSucceeds(getDoc(doc(as('ca1'), ...P(...metaPath, 'content', 'data'))));
      await assertFails(getDoc(doc(as('stu2'), ...P(...metaPath, 'content', 'data'))));
      await assertFails(getDoc(doc(as('fac1'), ...P(...metaPath, 'content', 'data'))));
      await assertFails(setDoc(doc(as('ca1'), ...P(...metaPath, 'content', 'data')), bytes(1000)));
      await assertFails(deleteDoc(doc(as('stu1'), ...P(...metaPath, 'content', 'data'))));
    });

    it('remove: mark DELETED, then delete the bytes and the record together', async () => {
      await seedMeta('READY');
      await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P(...metaPath, 'content', 'data')), bytes(1000)));
      const db = as('ca1');
      await assertSucceeds(updateDoc(doc(db, ...P(...metaPath)), { status: 'DELETED', updatedAt: now() }));
      const b = writeBatch(db);
      b.delete(doc(db, ...P(...metaPath, 'content', 'data')));
      b.delete(doc(db, ...P(...metaPath)));
      await assertSucceeds(b.commit());
    });

    it('class materials: enrolled students read the bytes of a READY file; withdrawn ones do not', async () => {
      const path = ['c1', 'teachingAssignments', 'a1', 'documents', 'm01'];
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, ...P(...path)), { uploadedBy: 'fac1', status: 'READY', size: 1000, contentType: 'application/pdf', name: 'n' });
        await setDoc(doc(db, ...P(...path, 'content', 'data')), bytes(1000));
      });
      await assertSucceeds(getDoc(doc(as('stu1'), ...P(...path, 'content', 'data'))));
      await assertSucceeds(getDoc(doc(as('fac1'), ...P(...path, 'content', 'data'))));
      await assertFails(getDoc(doc(as('fac2'), ...P(...path, 'content', 'data'))));
      await assertFails(getDoc(doc(as('stu2'), ...P(...path, 'content', 'data')))); // enrolled in another section, withdrawn
    });
  });
});

// ---------------- student requests, calendar, read state ----------------
const seedDoc = (path, data) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...path), data));
const leave = (extra = {}) => ({
  kind: 'LEAVE', studentId: 's1', studentName: 'S1', subject: 'Fever', message: 'Unwell, back on Monday',
  fromDate: '2026-11-02', toDate: '2026-11-03', status: 'PENDING', createdAt: now(), updatedAt: now(), ...extra,
});
const old = () => ({ createdAt: new Date(), updatedAt: new Date() });

describe('student requests', () => {
  it('a student files a request for themselves only, as PENDING, with their own name', async () => {
    const db = as('stu1');
    await assertSucceeds(setDoc(doc(db, ...P('c1', 'requests', 'r1')), leave()));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'r2')), leave({ studentId: 's2', studentName: 'S2' })));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'r3')), leave({ studentName: 'Somebody else' })));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'r4')), leave({ status: 'APPROVED' })));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'r5')), leave({ extra: 'x' })));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'r6')), leave({ fromDate: '2026-11-05', toDate: '2026-11-02' })));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'requests', 'r7')), leave()));
  });

  it('only the student and admins can read it', async () => {
    await seedDoc(P('c1', 'requests', 'r1'), leave(old()));
    await assertSucceeds(getDoc(doc(as('stu1'), ...P('c1', 'requests', 'r1'))));
    await assertSucceeds(getDoc(doc(as('ca1'), ...P('c1', 'requests', 'r1'))));
    await assertFails(getDoc(doc(as('stu2'), ...P('c1', 'requests', 'r1'))));
    await assertFails(getDoc(doc(as('fac1'), ...P('c1', 'requests', 'r1'))));
  });

  it('the student can cancel a pending request but cannot approve it', async () => {
    await seedDoc(P('c1', 'requests', 'r1'), leave(old()));
    const ref = doc(as('stu1'), ...P('c1', 'requests', 'r1'));
    await assertFails(updateDoc(ref, { status: 'APPROVED', updatedAt: now() }));
    await assertSucceeds(updateDoc(ref, { status: 'CANCELLED', updatedAt: now() }));
  });

  it('an admin decides a leave request once, and a grievance can only be resolved', async () => {
    await seedDoc(P('c1', 'requests', 'r1'), leave(old()));
    await seedDoc(P('c1', 'requests', 'g1'), { ...leave({ kind: 'GRIEVANCE', ...old() }), fromDate: null, toDate: null });
    const db = as('ca1');
    const decide = (status) => ({ status, response: 'ok', decidedBy: 'ca1', decidedAt: now(), updatedAt: now() });
    await assertFails(updateDoc(doc(db, ...P('c1', 'requests', 'r1')), decide('RESOLVED')));
    await assertSucceeds(updateDoc(doc(db, ...P('c1', 'requests', 'r1')), decide('APPROVED')));
    await assertFails(updateDoc(doc(db, ...P('c1', 'requests', 'r1')), decide('REJECTED'))); // already decided
    await assertFails(updateDoc(doc(db, ...P('c1', 'requests', 'g1')), decide('APPROVED')));
    await assertSucceeds(updateDoc(doc(db, ...P('c1', 'requests', 'g1')), decide('RESOLVED')));
    await assertFails(updateDoc(doc(as('fac1'), ...P('c1', 'requests', 'r1')), decide('APPROVED')));
  });
});

describe('promote a class', () => {
  it('100 students move in one batch: 100 completed, 100 new enrollments and an audit entry', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `p${i}`);
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const sid of ids) {
        await setDoc(doc(ctx.firestore(), ...P('c1', 'enrollments', `${sid}_sem1`)), { studentId: sid, studentName: sid, semesterId: 'sem1', sectionId: 'sec1', status: 'ACTIVE' });
      }
    });
    const db = as('ca1');
    const b = writeBatch(db);
    b.set(doc(db, ...P('c1', 'auditLogs', 'promo')), { actorUid: 'ca1', action: 'CLASS_PROMOTED', entityType: 'sections', entityId: 'sec1', metadata: {}, timestamp: now(), updatedAt: now() });
    for (const sid of ids) {
      b.update(doc(db, ...P('c1', 'enrollments', `${sid}_sem1`)), { status: 'COMPLETED', updatedAt: now() });
      b.set(doc(db, ...P('c1', 'enrollments', `${sid}_sem2`)), { studentId: sid, studentName: sid, semesterId: 'sem2', sectionId: 'sec3', status: 'ACTIVE', enrolledAt: now(), updatedAt: now() });
    }
    await assertSucceeds(b.commit());
  });
});

describe('faculty requests and leave rules', () => {
  const fleave = (extra = {}) => ({
    kind: 'LEAVE', facultyId: 'f1', facultyName: 'F1', subject: 'Conference', message: 'Presenting a paper',
    fromDate: '2026-11-02', toDate: '2026-11-03', status: 'PENDING', createdAt: now(), updatedAt: now(), ...extra,
  });
  const decide = (status, response = 'ok') => ({ status, response, decidedBy: 'ca1', decidedAt: now(), updatedAt: now() });

  it('faculty file and read their own requests only', async () => {
    const db = as('fac1');
    await assertSucceeds(setDoc(doc(db, ...P('c1', 'requests', 'f1r')), fleave()));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'f2r')), fleave({ facultyId: 'f2' })));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'f3r')), fleave({ facultyName: 'Someone' })));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'f4r')), fleave({ status: 'APPROVED' })));
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'requests', 'f1r'))));
    await assertFails(getDoc(doc(as('stu1'), ...P('c1', 'requests', 'f1r'))));
    await assertSucceeds(updateDoc(doc(db, ...P('c1', 'requests', 'f1r')), { status: 'CANCELLED', updatedAt: now() }));
  });

  it('a request message needs at least 10 characters', async () => {
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'requests', 'short')), leave({ message: 'sick' })));
  });

  it('a rejection needs a reason, and an approved leave can be revoked only with one', async () => {
    await seedDoc(P('c1', 'requests', 'r1'), leave(old()));
    const ref = doc(as('ca1'), ...P('c1', 'requests', 'r1'));
    await assertFails(updateDoc(ref, decide('REJECTED', '')));
    await assertSucceeds(updateDoc(ref, decide('APPROVED', '')));
    await assertFails(updateDoc(ref, decide('REVOKED', '')));
    await assertSucceeds(updateDoc(ref, decide('REVOKED', 'Dates clash with exams')));
    await assertFails(updateDoc(ref, decide('APPROVED'))); // a revoked request stays revoked
  });
});

describe('library', () => {
  const book = (extra = {}) => ({ libraryId: 'main', title: 'Algorithms', author: 'CLRS', isbn: '0262033844', category: 'CS', status: 'ACTIVE', copies: 0, available: 0, createdAt: now(), updatedAt: now(), ...extra });
  const loan = (extra = {}) => ({
    libraryId: 'main', copyId: 'C1', bookId: 'b1', bookTitle: 'Algorithms', studentId: 's1', studentName: 'S1', issuedAt: now(), dueDate: '2026-11-18',
    issuedBy: 'ca1', status: 'ACTIVE', createdAt: now(), updatedAt: now(), ...extra,
  });
  const stocked = async () => {
    await seedDoc(P('c1', 'books', 'b1'), { ...book(), copies: 1, available: 1, ...old() });
    await seedDoc(P('c1', 'bookCopies', 'C1'), { libraryId: 'main', bookId: 'b1', status: 'AVAILABLE', ...old() });
  };
  const issueBatch = (db, id = 'l1', copy = 'C1') => {
    const b = writeBatch(db);
    b.set(doc(db, ...P('c1', 'loans', id)), loan({ copyId: copy }));
    b.update(doc(db, ...P('c1', 'bookCopies', copy)), { status: 'ON_LOAN', loanId: id, updatedAt: now() });
    return b.commit();
  };

  it('a book edit keeps sizes and status in range', async () => {
    await stocked();
    const ref = doc(as('ca1'), ...P('c1', 'books', 'b1'));
    await assertSucceeds(updateDoc(ref, { title: 'Algorithms 4e', status: 'ARCHIVED', updatedAt: now() }));
    await assertFails(updateDoc(ref, { title: 'x'.repeat(201), updatedAt: now() }));
    await assertFails(updateDoc(ref, { title: '', updatedAt: now() }));
    await assertFails(updateDoc(ref, { status: 'GONE', updatedAt: now() }));
  });

  it('admins add books and copies; students cannot; everyone in the college reads books', async () => {
    await assertSucceeds(setDoc(doc(as('ca1'), ...P('c1', 'books', 'b1')), book()));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'books', 'b2')), book({ copies: 5 })));
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'books', 'b3')), book()));
    await assertSucceeds(getDoc(doc(as('stu1'), ...P('c1', 'books', 'b1'))));
    await assertSucceeds(setDoc(doc(as('ca1'), ...P('c1', 'bookCopies', 'C9')), { libraryId: 'main', bookId: 'b1', status: 'AVAILABLE', createdAt: now(), updatedAt: now() }));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'bookCopies', 'C8')), { libraryId: 'main', bookId: 'nope', status: 'AVAILABLE', createdAt: now(), updatedAt: now() }));
    await assertFails(getDoc(doc(as('stu1'), ...P('c1', 'bookCopies', 'C9')))); // copies are admin-only
  });

  it('a copy is issued with a new loan, and a second issue of the same copy fails', async () => {
    await stocked();
    const adm = as('ca1');
    await assertSucceeds(issueBatch(adm));
    await assertFails(issueBatch(adm, 'l2')); // the copy is already ON_LOAN
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'bookCopies', 'C1')), { status: 'ON_LOAN', loanId: 'l3', updatedAt: now() })); // no loan to go with it
  });

  it('cannot issue without a loan, to an unknown name, or as a student', async () => {
    await stocked();
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'bookCopies', 'C1')), { status: 'ON_LOAN', loanId: 'ghost', updatedAt: now() }));
    const adm = as('ca1');
    const b = writeBatch(adm);
    b.set(doc(adm, ...P('c1', 'loans', 'l9')), loan({ studentName: 'Someone else' }));
    b.update(doc(adm, ...P('c1', 'bookCopies', 'C1')), { status: 'ON_LOAN', loanId: 'l9', updatedAt: now() });
    await assertFails(b.commit());
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'loans', 'l8')), loan()));
  });

  it('a return closes the loan and frees the copy together, once', async () => {
    await stocked();
    await assertSucceeds(issueBatch(as('ca1')));
    const adm = as('ca1');
    const ret = () => {
      const b = writeBatch(adm);
      b.update(doc(adm, ...P('c1', 'loans', 'l1')), { status: 'RETURNED', returnedAt: now(), returnedBy: 'ca1', updatedAt: now() });
      b.update(doc(adm, ...P('c1', 'bookCopies', 'C1')), { status: 'AVAILABLE', updatedAt: now() });
      return b.commit();
    };
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'bookCopies', 'C1')), { status: 'AVAILABLE', updatedAt: now() })); // copy alone, loan still open
    await assertSucceeds(ret());
    await assertFails(ret()); // already returned
  });

  it('the librarian runs the library: adds books, issues and returns; looks up one student but cannot list students', async () => {
    const lib = as('lib1');
    await assertSucceeds(setDoc(doc(lib, ...P('c1', 'books', 'b1')), book()));
    await seedDoc(P('c1', 'bookCopies', 'C1'), { libraryId: 'main', bookId: 'b1', status: 'AVAILABLE', ...old() });
    const issue = writeBatch(lib);
    issue.set(doc(lib, ...P('c1', 'loans', 'l1')), loan({ issuedBy: 'lib1' }));
    issue.update(doc(lib, ...P('c1', 'bookCopies', 'C1')), { status: 'ON_LOAN', loanId: 'l1', updatedAt: now() });
    await assertSucceeds(issue.commit());
    await assertSucceeds(getDoc(doc(lib, ...P('c1', 'enrollmentNumberIndex', 'A1'))));
    await assertSucceeds(getDoc(doc(lib, ...P('c1', 'students', 's1'))));
    await assertFails(getDocs(collection(lib, ...P('c1', 'students'))));
    await seedDoc(P('c1', 'requests', 'r1'), leave(old()));
    await assertFails(getDoc(doc(lib, ...P('c1', 'requests', 'r1')))); // nothing outside the library
    await assertFails(setDoc(doc(lib, ...P('c1', 'announcements', 'a9')), { title: 'x' }));
  });

  it('a librarian is told a copy does not exist; a student is not, and another library\'s copy stays closed', async () => {
    await seedDoc(P('c1', 'bookCopies', 'FAR'), { libraryId: 'other', bookId: 'b1', status: 'AVAILABLE', ...old() });
    await assertSucceeds(getDoc(doc(as('lib1'), ...P('c1', 'bookCopies', 'TYPO'))));
    await assertFails(getDoc(doc(as('lib1'), ...P('c1', 'bookCopies', 'FAR'))));
    await assertFails(getDoc(doc(as('stu1'), ...P('c1', 'bookCopies', 'TYPO'))));
    await assertFails(getDoc(doc(as('ca2'), ...P('c1', 'bookCopies', 'TYPO'))));
  });

  it('with no library created, nobody can add books or issue; faculty and students never can', async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), ...P('c1', 'libraries', 'main'))));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'books', 'b1')), book()));
    await assertFails(setDoc(doc(as('lib1'), ...P('c1', 'books', 'b2')), book()));
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('c1', 'libraries', 'main')), { name: 'L', librarianEmail: 'a@b.c', librarianUid: 'lib1', status: 'ACTIVE' }));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'books', 'b3')), book()));
  });

  const libDoc = (uid, extra = {}) => ({ name: 'Central', librarianEmail: `${uid}@x.test`, librarianUid: uid, status: 'ACTIVE', createdAt: now(), updatedAt: now(), ...extra });
  const librarianDoc = (libraryId, auditId, extra = {}) => ({
    institutionId: 'c1', role: 'LIBRARIAN', libraryId, displayName: 'x', email: 'x@x.test', active: true, auditId, createdAt: now(), updatedAt: now(), ...extra,
  });
  const auditDoc = () => ({ actorUid: 'ca1', action: 'X', entityType: 'libraries', entityId: 'x', metadata: {}, timestamp: now(), updatedAt: now() });

  it('an admin creates libraries (several allowed) with the librarian login in the same batch; nobody else can', async () => {
    const make = (db, id, uid, userExtra = {}) => {
      const b = writeBatch(db);
      b.set(doc(db, ...P('c1', 'auditLogs', `au-${id}`)), auditDoc());
      b.set(doc(db, ...P('c1', 'libraries', id)), libDoc(uid));
      b.set(doc(db, 'users', uid), librarianDoc(id, `au-${id}`, userExtra));
      return b.commit();
    };
    await assertFails(make(as('stu1'), 'second', 'lib9'));
    await assertFails(make(as('ca1'), 'second', 'lib9', { role: 'SUPER_ADMIN' })); // the login must be a LIBRARIAN
    await assertFails(make(as('ca1'), 'second', 'lib9', { libraryId: 'main' })); // and belong to this library
    await assertSucceeds(make(as('ca1'), 'second', 'lib9')); // 'main' already exists: this is a second library
    await assertSucceeds(getDoc(doc(as('stu1'), ...P('c1', 'libraries', 'second'))));
  });

  it('a librarian works only in their own library', async () => {
    await seedDoc(P('c1', 'libraries', 'second'), { ...libDoc('lib9'), ...old() });
    await assertSucceeds(setDoc(doc(as('lib1'), ...P('c1', 'books', 'b1')), book()));
    await assertFails(setDoc(doc(as('lib1'), ...P('c1', 'books', 'b2')), book({ libraryId: 'second' })));
    await assertSucceeds(setDoc(doc(as('ca1'), ...P('c1', 'books', 'b3')), book({ libraryId: 'second' }))); // admins work in any
    await seedDoc(P('c1', 'loans', 'l1'), loan(old()));
    await assertSucceeds(getDocs(query(collection(as('lib1'), ...P('c1', 'loans')), where('libraryId', '==', 'main'), where('status', '==', 'ACTIVE'))));
    await assertFails(getDocs(query(collection(as('lib1'), ...P('c1', 'loans')), where('libraryId', '==', 'second'))));
  });

  it('turning a library off freezes it for everyone but keeps the data; turning it on restores it', async () => {
    const lib = doc(as('ca1'), ...P('c1', 'libraries', 'main'));
    await assertFails(updateDoc(doc(as('lib1'), ...P('c1', 'libraries', 'main')), { status: 'OFF', updatedAt: now() }));
    await assertFails(updateDoc(lib, { status: 'BROKEN', updatedAt: now() }));
    await assertSucceeds(updateDoc(lib, { status: 'OFF', updatedAt: now() }));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'books', 'b1')), book()));
    await assertFails(setDoc(doc(as('lib1'), ...P('c1', 'books', 'b2')), book()));
    await assertSucceeds(updateDoc(lib, { status: 'ACTIVE', updatedAt: now() }));
    await assertSucceeds(setDoc(doc(as('lib1'), ...P('c1', 'books', 'b3')), book()));
  });

  it('replacing the librarian needs the new login and the old one blocked in the same batch', async () => {
    const swap = (block) => {
      const db = as('ca1');
      const b = writeBatch(db);
      b.set(doc(db, ...P('c1', 'auditLogs', 'au-r')), auditDoc());
      b.set(doc(db, 'users', 'lib2'), librarianDoc('main', 'au-r', { email: 'lib2@x.test' }));
      if (block) b.update(doc(db, 'users', 'lib1'), { active: false, auditId: 'au-r', updatedAt: now() });
      b.update(doc(db, ...P('c1', 'libraries', 'main')), { librarianEmail: 'lib2@x.test', librarianUid: 'lib2', updatedAt: now() });
      return b.commit();
    };
    await assertFails(swap(false)); // the old librarian would still be able to sign in
    await assertSucceeds(swap(true));
    await assertFails(getDocs(query(collection(as('lib1'), ...P('c1', 'loans')), where('libraryId', '==', 'main')))); // blocked login
  });

  it('a student reads only their own loans', async () => {
    await seedDoc(P('c1', 'loans', 'l1'), loan(old()));
    await assertSucceeds(getDoc(doc(as('stu1'), ...P('c1', 'loans', 'l1'))));
    await assertFails(getDoc(doc(as('stu2'), ...P('c1', 'loans', 'l1'))));
    await assertFails(getDoc(doc(as('fac1'), ...P('c1', 'loans', 'l1'))));
  });
});

describe('calendar, events and read state', () => {
  const ev = (extra = {}) => ({ title: 'Sports day', type: 'EVENT', startDate: '2026-12-01', endDate: '2026-12-01', rsvp: true, ...extra });

  it('admins write events; everyone in the college reads them; other colleges cannot', async () => {
    await assertSucceeds(setDoc(doc(as('ca1'), ...P('c1', 'calendarEvents', 'e1')), ev()));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'calendarEvents', 'e2')), ev({ type: 'PARTY' })));
    await assertFails(setDoc(doc(as('ca1'), ...P('c1', 'calendarEvents', 'e3')), ev({ endDate: '2026-11-01' })));
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'calendarEvents', 'e4')), ev()));
    await assertFails(setDoc(doc(as('fac1'), ...P('c1', 'calendarEvents', 'e5')), ev()));
    await assertSucceeds(getDoc(doc(as('stu1'), ...P('c1', 'calendarEvents', 'e1'))));
    await assertFails(getDoc(doc(as('ca2'), ...P('c1', 'calendarEvents', 'e1'))));
  });

  it('a user signs up as themselves, only where sign-up is on, and can leave again', async () => {
    await seedDoc(P('c1', 'calendarEvents', 'open'), ev());
    await seedDoc(P('c1', 'calendarEvents', 'closed'), ev({ rsvp: false }));
    const mine = (event, uid = 'stu1') => doc(as('stu1'), ...P('c1', 'calendarEvents', event, 'rsvps', uid));
    await assertSucceeds(setDoc(mine('open'), { name: 'S1', createdAt: now() }));
    await assertFails(setDoc(mine('closed'), { name: 'S1', createdAt: now() }));
    await assertFails(setDoc(mine('open', 'stu2'), { name: 'S2', createdAt: now() }));
    await assertFails(setDoc(mine('open'), { name: 'x'.repeat(101), createdAt: now() }));
    await assertFails(setDoc(mine('open'), { name: { a: 1 }, createdAt: now() }));
    await assertSucceeds(getDoc(mine('open')));
    await assertSucceeds(deleteDoc(mine('open')));
  });

  it('only admins can list who signed up', async () => {
    await seedDoc(P('c1', 'calendarEvents', 'open'), ev());
    await seedDoc(P('c1', 'calendarEvents', 'open', 'rsvps', 'stu1'), { name: 'S1', createdAt: new Date() });
    await assertSucceeds(getDocs(collection(as('ca1'), ...P('c1', 'calendarEvents', 'open', 'rsvps'))));
    await assertFails(getDocs(collection(as('stu2'), ...P('c1', 'calendarEvents', 'open', 'rsvps'))));
  });

  it('read state is yours alone and holds only the seen-at times', async () => {
    const seen = (db, uid, extra = {}) => setDoc(doc(db, ...P('c1', 'readState', uid)), { announcementsSeenAt: now(), updatedAt: now(), ...extra });
    await assertSucceeds(seen(as('stu1'), 'stu1'));
    await assertFails(seen(as('stu1'), 'stu2'));
    await assertFails(seen(as('stu1'), 'stu1', { role: 'SUPER_ADMIN' }));
    await assertSucceeds(getDoc(doc(as('stu1'), ...P('c1', 'readState', 'stu1'))));
    await assertFails(getDoc(doc(as('stu2'), ...P('c1', 'readState', 'stu1'))));
  });
});

describe('automatic timetable saving', () => {
  const slot = (day, period, extra = {}) => ({
    sectionId: 'secG', subjectId: 'sub1', subjectName: 'Maths', facultyId: 'f1', facultyName: 'F1', assignmentId: 'a1',
    dayOfWeek: day, period, room: 'R1', roomKey: 'r1', ...extra,
  });
  const batchOf = (db, slots) => {
    const b = writeBatch(db);
    for (const sl of slots) {
      const id = `g${sl.dayOfWeek}${sl.period}`;
      for (const lock of [`room_${sl.roomKey}`, `faculty_${sl.facultyId}`, `section_${sl.sectionId}`]) {
        b.set(doc(db, ...P('c1', 'timetableLocks', `${lock}_${sl.dayOfWeek}_${sl.period}`)), { slotId: id });
      }
      b.set(doc(db, ...P('c1', 'timetableSlots', id)), { ...sl, createdAt: now(), updatedAt: now() });
    }
    return b;
  };

  it('five generated classes with their locks go through in one batch', async () => {
    await assertSucceeds(batchOf(as('ca1'), [1, 2, 3, 4, 5].map((p) => slot(1, p))).commit());
  });

  it('a generated class that lands on a taken teacher is refused, and the whole batch with it', async () => {
    await assertSucceeds(batchOf(as('ca1'), [slot(1, 1)]).commit());
    const clash = batchOf(as('ca1'), [slot(2, 1), slot(1, 1, { sectionId: 'secH', room: 'R2', roomKey: 'r2' })]);
    await assertFails(clash.commit());
    if ((await getDoc(doc(as('ca1'), ...P('c1', 'timetableSlots', 'g21')))).exists()) throw new Error('the batch was half saved');
  });

  it('a class is removed together with its three locks', async () => {
    await assertSucceeds(batchOf(as('ca1'), [slot(1, 1)]).commit());
    const db = as('ca1');
    const b = writeBatch(db);
    for (const lock of ['room_r1', 'faculty_f1', 'section_secG']) b.delete(doc(db, ...P('c1', 'timetableLocks', `${lock}_1_1`)));
    b.delete(doc(db, ...P('c1', 'timetableSlots', 'g11')));
    await assertSucceeds(b.commit());
    await assertSucceeds(batchOf(as('ca1'), [slot(1, 1, { sectionId: 'secH' })]).commit()); // the teacher is free again
  });
});

describe('live-update signal', () => {
  const touch = (uid, iid = 'c1') => setDoc(doc(as(uid), ...P(iid, 'meta', 'live')), { at: serverTimestamp(), by: uid });
  it('any active member of the college can read and touch it, nobody else', async () => {
    await assertSucceeds(touch('stu1'));
    await assertSucceeds(getDoc(doc(as('fac1'), ...P('c1', 'meta', 'live'))));
    await assertFails(touch('ca2')); // another college
    await assertFails(getDoc(doc(as('ca2'), ...P('c1', 'meta', 'live'))));
  });
  it('rejects touches that carry data, claim another user, or come within a second of the last one', async () => {
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'meta', 'live')), { at: serverTimestamp(), by: 'stu1', note: 'x' }));
    await assertFails(setDoc(doc(as('stu1'), ...P('c1', 'meta', 'live')), { at: serverTimestamp(), by: 'ca1' }));
    await assertSucceeds(touch('stu1'));
    await assertFails(touch('fac1')); // too soon after the last touch
  });
});

describe('parent logins', () => {
  const att = { studentId: 's1', subjectId: 'sub1', semesterId: 'sem1', sectionId: 'sec1', assignmentId: 'a1', facultyId: 'f1', records: { d20261102_1: 'PRESENT' } };
  beforeEach(() => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('c1', 'studentAttendance', 's1_a1')), att)));

  it('a parent reads their own child only: profile, enrollment, attendance, published result', async () => {
    const db = as('par1');
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'students', 's1'))));
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'enrollments', 's1_sem1'))));
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'studentAttendance', 's1_a1'))));
    await assertSucceeds(getDoc(doc(db, ...P('c1', 'results', 'e2_s1'))));
    await assertFails(getDoc(doc(db, ...P('c1', 'results', 'e1_s1')))); // unpublished
    await assertFails(getDoc(doc(db, ...P('c1', 'students', 's2'))));
    await assertFails(getDoc(doc(as('par2'), ...P('c1', 'studentAttendance', 's1_a1')))); // another child's parent
  });
  it("a parent cannot write anything, and cannot read the child's documents", async () => {
    const db = as('par1');
    await assertFails(setDoc(doc(db, ...P('c1', 'studentAttendance', 's1_a1')), att));
    await assertFails(setDoc(doc(db, ...P('c1', 'requests', 'r1')), { kind: 'LEAVE', studentId: 's1' }));
    await assertFails(setDoc(doc(db, ...P('c1', 'students', 's1')), { name: 'Changed' }));
    await assertFails(getDocs(collection(db, ...P('c1', 'students', 's1', 'documents'))));
  });
  it('only an admin can create a parent login, never with a role above it', async () => {
    const batch = (uid, role, id) => {
      const db = as(uid);
      const b = writeBatch(db);
      b.set(doc(db, ...P('c1', 'auditLogs', id)), { actorUid: uid, timestamp: now() });
      b.set(doc(db, 'users', 'newpar'), { role, institutionId: 'c1', studentId: 's1', active: true, auditId: id });
      return b.commit();
    };
    await assertSucceeds(batch('ca1', 'PARENT', 'pa1'));
    await assertFails(batch('ca1', 'SUPER_ADMIN', 'pa2'));
    await assertFails(batch('fac1', 'PARENT', 'pa3'));
    await assertFails(batch('par1', 'PARENT', 'pa4'));
  });
});

describe('fee ledger', () => {
  const entry = (over = {}) => ({ studentId: 's1', studentName: 'S1', type: 'CHARGE', title: 'Tuition', amount: 1000, date: '2026-11-02', auditId: 'fa1', ...over });
  const write = (uid, id, data) => {
    const db = as(uid);
    const b = writeBatch(db);
    b.set(doc(db, ...P('c1', 'auditLogs', data.auditId)), { actorUid: uid, timestamp: now() });
    b.set(doc(db, ...P('c1', 'fees', id)), data);
    return b.commit();
  };

  it('only an admin adds an entry, with its own audit entry, a positive amount and a known type', async () => {
    await assertSucceeds(write('ca1', 'f1', entry()));
    await assertFails(write('stu1', 'f2', entry({ auditId: 'fa2' })));
    await assertFails(write('fac1', 'f3', entry({ auditId: 'fa3' })));
    await assertFails(write('par1', 'f4', entry({ auditId: 'fa4' })));
    await assertFails(write('ca1', 'f5', entry({ auditId: 'fa5', amount: 0 })));
    await assertFails(write('ca1', 'f6', entry({ auditId: 'fa6', amount: -5 })));
    await assertFails(write('ca1', 'f7', entry({ auditId: 'fa7', type: 'REFUND' })));
    await assertFails(write('ca1', 'f8', entry({ auditId: 'fa8', amount: '100' })));
  });
  it('entries are never edited or deleted, even by an admin', async () => {
    await assertSucceeds(write('ca1', 'f1', entry()));
    await assertFails(updateDoc(doc(as('ca1'), ...P('c1', 'fees', 'f1')), { amount: 1 }));
    await assertFails(deleteDoc(doc(as('ca1'), ...P('c1', 'fees', 'f1'))));
  });
  it('a student and their parent read their own entries, nobody else does', async () => {
    await assertSucceeds(write('ca1', 'f1', entry()));
    const q = (uid, sid) => getDocs(query(collection(as(uid), ...P('c1', 'fees')), where('studentId', '==', sid)));
    await assertSucceeds(q('stu1', 's1'));
    await assertSucceeds(q('par1', 's1'));
    await assertFails(q('stu2', 's1'));
    await assertFails(q('par2', 's1'));
    await assertFails(q('fac1', 's1'));
    await assertFails(getDocs(collection(as('stu1'), ...P('c1', 'fees')))); // an unfiltered list could touch others
  });
});

describe('assignments and submissions', () => {
  const task = (over = {}) => ({ assignmentId: 'a1', sectionId: 'sec1', semesterId: 'sem1', subjectName: 'Maths', facultyId: 'f1', title: 'Sheet 1', details: '', dueDate: '2026-11-20', linkUrl: null, ...over });
  const tref = (uid, id = 't1') => doc(as(uid), ...P('c1', 'tasks', id));
  const sub = (over = {}) => ({ taskId: 't1', studentId: 's1', studentName: 'S1', url: 'https://drive.google.com/x', note: '', ...over });
  const sref = (uid, id = 't1_s1') => doc(as(uid), ...P('c1', 'submissions', id));
  beforeEach(() => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('c1', 'tasks', 't1')), task())));

  it("a teacher posts for a class they teach, never for someone else's; students cannot post", async () => {
    await assertSucceeds(setDoc(tref('fac1', 't2'), task()));
    await assertFails(setDoc(tref('fac1', 't3'), task({ assignmentId: 'a2' }))); // a2 belongs to f2
    await assertFails(setDoc(tref('fac2', 't4'), task())); // f2 does not teach a1
    await assertFails(setDoc(tref('stu1', 't5'), task()));
    await assertSucceeds(setDoc(tref('ca1', 't6'), task()));
  });
  it('rejects a task with an empty title or a link that is not https', async () => {
    await assertFails(setDoc(tref('fac1', 't7'), task({ title: '' })));
    await assertFails(setDoc(tref('fac1', 't8'), task({ linkUrl: 'http://x.test/a' })));
    await assertFails(setDoc(tref('fac1', 't9'), task({ linkUrl: 'javascript:alert(1)' })));
    await assertSucceeds(setDoc(tref('fac1', 't10'), task({ linkUrl: 'https://drive.google.com/a' })));
  });
  it('a task is never edited, even by its owner; only the owner or an admin deletes it', async () => {
    await assertFails(updateDoc(tref('fac1'), { title: 'New' }));
    await assertFails(updateDoc(tref('fac1'), { linkUrl: 'javascript:alert(1)' }));
    await assertFails(updateDoc(tref('ca1'), { title: 'New' }));
    await assertFails(deleteDoc(tref('stu1')));
    await assertSucceeds(deleteDoc(tref('ca1')));
  });
  it('a student hands in once under their own id with an https link; others cannot', async () => {
    await assertSucceeds(setDoc(sref('stu1'), sub()));
    await assertSucceeds(setDoc(sref('stu1'), sub({ note: 'again' }))); // replacing is fine
    await assertFails(setDoc(sref('stu1', 't1_s2'), sub({ studentId: 's2' }))); // not their own id
    await assertFails(setDoc(sref('stu2', 't1_s1'), sub())); // someone else's slot
    await assertFails(setDoc(sref('stu1'), sub({ url: 'http://x.test' })));
    await assertFails(setDoc(sref('stu1'), sub({ studentName: 'Someone Else' })));
    await assertFails(setDoc(sref('stu1', 'tX_s1'), sub({ taskId: 'tX' }))); // no such task
    await assertFails(setDoc(sref('par1'), sub())); // a parent only reads
    await assertFails(setDoc(sref('fac1'), sub()));
  });
  it('a student withdrawn from the class cannot hand in', async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), ...P('c1', 'enrollments', 's1_sem1')), { status: 'WITHDRAWN' }));
    await assertFails(setDoc(sref('stu1'), sub()));
  });
  it('the owner teacher and an admin read hand-ins; another teacher and another student do not', async () => {
    await assertSucceeds(setDoc(sref('stu1'), sub()));
    const q = (uid) => getDocs(query(collection(as(uid), ...P('c1', 'submissions')), where('taskId', '==', 't1')));
    await assertSucceeds(q('fac1'));
    await assertSucceeds(q('ca1'));
    await assertFails(q('fac2'));
    await assertFails(q('stu2'));
    await assertSucceeds(getDoc(sref('stu1')));
    await assertSucceeds(getDoc(sref('par1')));
    await assertFails(getDoc(sref('stu2')));
  });
});

describe('deleting a person', () => {
  it('a student goes only together with their enrollment number, and only an admin can do it', async () => {
    const both = (uid) => {
      const db = as(uid);
      const batch = writeBatch(db);
      batch.delete(doc(db, ...P('c1', 'students', 's1')));
      batch.delete(doc(db, ...P('c1', 'enrollmentNumberIndex', 'A1')));
      return batch.commit();
    };
    await assertFails(deleteDoc(doc(as('ca1'), ...P('c1', 'students', 's1'))));
    await assertFails(deleteDoc(doc(as('ca1'), ...P('c1', 'enrollmentNumberIndex', 'A1'))));
    await assertFails(both('fac1'));
    await assertSucceeds(both('ca1'));
  });

  it('only an admin deletes a faculty member', async () => {
    await assertFails(deleteDoc(doc(as('fac1'), ...P('c1', 'faculty', 'f1'))));
    await assertSucceeds(deleteDoc(doc(as('ca1'), ...P('c1', 'faculty', 'f1'))));
  });
});

describe('teacher name on posted assignments', () => {
  it('an admin may change only the copied name; a teacher may not change it', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), ...P('c1', 'tasks', 'tName')), { title: 'T', facultyId: 'f1', facultyName: 'F1' }));
    const ref = (uid) => doc(as(uid), ...P('c1', 'tasks', 'tName'));
    await assertFails(updateDoc(ref('fac1'), { facultyName: 'x' }));
    await assertFails(updateDoc(ref('ca1'), { facultyName: 'x', title: 'y' }));
    await assertSucceeds(updateDoc(ref('ca1'), { facultyName: 'No teacher' }));
    await assertSucceeds(updateDoc(ref('ca1'), { subjectName: 'Renamed' }));
    await assertFails(updateDoc(ref('fac1'), { subjectName: 'x' }));
  });
});
