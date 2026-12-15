import { useEffect, useState } from 'react';
import { getDoc, query, where } from 'firebase/firestore';
import { useCtx } from '../app/AuthProvider';
import { classLine, currentEnrollment } from '../lib/calc';
import { list } from '../lib/data';
import { tcol, tdoc } from '../lib/tenant';

async function loadClass(iid, studentId) {
  const e = currentEnrollment(await list(query(tcol(iid, 'enrollments'), where('studentId', '==', studentId), where('status', '==', 'ACTIVE'))));
  if (!e) return '';
  const get = async (collection, id) => (await getDoc(tdoc(iid, collection, id))).data();
  const [course, semester, section] = await Promise.all([get('courses', e.courseId), get('semesters', e.semesterId), get('sections', e.sectionId)]);
  const departmentId = semester?.departmentId ?? course?.departmentId; // older semesters take it from the course
  const department = departmentId ? await get('departments', departmentId) : null;
  return classLine(department?.name, semester?.number, section?.name);
}

// The student's current class, under their name. Shows the fallback while loading, when not enrolled or when a read fails.
export default function StudentClass({ fallback }) {
  const { iid, profile } = useCtx();
  const [line, setLine] = useState('');
  // Read once per visit, not useAsync: that reloads on every college change, and this sits on every page.
  useEffect(() => { loadClass(iid, profile.studentId).then(setLine, () => {}); }, [iid, profile.studentId]);
  return <span className={`block [overflow-wrap:anywhere] ${line ? '' : 'capitalize'}`}>{line || fallback}</span>;
}
