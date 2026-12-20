import { useRef } from 'react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { subjectFromRow } from '../../lib/calc';
import { list } from '../../lib/data';
import ImportCsv from '../../components/ImportCsv';
import { Alert, useAsync } from '../../components/ui';

export default function ImportSubjects({ onClose }) {
  const { iid, uid } = useCtx();
  const found = useAsync(() => Promise.all(['courses', 'departments', 'subjects'].map((name) => list(tcol(iid, name)))), [iid]);
  const added = useRef([]); // so a row repeated in the file is refused too
  return (
    <ImportCsv
      title="Import subjects" noun="subject" columns={['courseCode', 'departmentCode', 'semester', 'name', 'code', 'maxMarks', 'passMarks']}
      sample={['BTECH', 'CSE', '1', 'Engineering Mathematics', 'MA101', '100', '40']}
      ready={Boolean(found.data)} onClose={onClose}
      save={async (row) => {
        const [courses, departments, subjects] = found.data;
        const data = subjectFromRow(row, courses, departments, [...subjects, ...added.current]);
        const ref = doc(tcol(iid, 'subjects'));
        const batch = writeBatch(db);
        audit(batch, { iid, uid }, 'SUBJECT_CREATED', 'subjects', ref.id, { name: data.name });
        batch.set(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        await batch.commit();
        added.current.push(data);
      }}
    >
      <Alert kind="error">{found.error?.message}</Alert>
    </ImportCsv>
  );
}
