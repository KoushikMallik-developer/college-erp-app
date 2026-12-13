// The features a platform admin can switch off per college (institutions/{iid}.off lists the keys that are off).
// A page feature's key is its route ("library" is /library), which is how App.jsx hides it. Ask ctx.has(key).
export const FEATURES = [
  ['timetable', 'Timetable'], ['attendance', 'Attendance'], ['exams', 'Exams, marks and results'], ['assignments', 'Assignments'],
  ['materials', 'Class materials'], ['fees', 'Fees'], ['library', 'Library'], ['calendar', 'Calendar'], ['requests', 'Leave requests and concerns'],
  ['announcements', 'Announcements'], ['documents', 'Student and faculty documents'], ['parents', 'Parent logins'],
  ['search', 'Search'], ['notifications', 'Notification bell'],
];

// `off` is institutions/{iid}.off. Lower-cased because addresses are matched ignoring case: /Library is the library too.
// The router also reads %xx codes (/librar%79), so they are turned back into letters first.
export const featureOn = (off, feature) => !off?.includes(feature?.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).toLowerCase());
