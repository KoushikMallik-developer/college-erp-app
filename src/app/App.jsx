import { Suspense, lazy, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { BookOpen, CalendarDays, ClipboardList, Wallet, ClipboardCheck, Clock, FileText, GraduationCap, History, LayoutDashboard, Library as LibraryIcon, LogOut, Megaphone, Menu, MessageSquare, Settings as SettingsIcon, ShieldCheck, UserRound, Users as UsersIcon } from 'lucide-react';
import BrandMark from '../components/BrandMark';
import StudentClass from '../components/StudentClass';
import { useCtx } from './AuthProvider';
import LiveProvider from './LiveProvider';
import { Alert, Loading, Spinner, iconBtn, iconBtnBase } from '../components/ui';
import ErrorBoundary from '../components/ErrorBoundary';
import Bell from '../components/Bell';
import SearchPalette from '../components/SearchPalette';
import { OfflineBanner, ThemeToggle } from '../components/widgets';
import { ROLES, isAdminRole, isWardRole } from '../lib/tenant';
import Login from '../features/auth/Login';
import { ClassWatcher } from '../features/dashboard/ClassNow';
const Landing = lazy(() => import('../features/landing/Landing'));
const Dashboard = lazy(() => import('../features/dashboard/Dashboard'));
const Colleges = lazy(() => import('../features/platform/Colleges'));
const PlatformAdmins = lazy(() => import('../features/platform/PlatformAdmins'));
const Students = lazy(() => import('../features/students/Students'));
const StudentDetail = lazy(() => import('../features/students/StudentDetail'));
const Faculty = lazy(() => import('../features/faculty/Faculty'));
const FacultyDetail = lazy(() => import('../features/faculty/FacultyDetail'));
const Academics = lazy(() => import('../features/academics/Academics'));
const Timetable = lazy(() => import('../features/academics/Timetable'));
const Attendance = lazy(() => import('../features/attendance/Attendance'));
const Exams = lazy(() => import('../features/exams/Exams'));
const Materials = lazy(() => import('../features/materials/Materials'));
const Announcements = lazy(() => import('../features/announcements/Announcements'));
const Users = lazy(() => import('../features/users/Users'));
const Settings = lazy(() => import('../features/users/Settings'));
const Profile = lazy(() => import('../features/users/Profile'));
const Calendar = lazy(() => import('../features/calendar/Calendar'));
const Requests = lazy(() => import('../features/requests/Requests'));
const Library = lazy(() => import('../features/library/Library'));
const Assignments = lazy(() => import('../features/assignments/Assignments'));
const Fees = lazy(() => import('../features/fees/Fees'));

function navFor(role) {
  if (role === ROLES.PLATFORM_ADMIN) return [['/dashboard', 'Colleges'], ['/admins', 'Platform admins']];
  const common = [['/dashboard', 'Dashboard']];
  if (isAdminRole(role)) {
    return [
      ...common,
      ['/students', 'Students'], ['/faculty', 'Faculty'], ['/academics', 'Academics'],
      ['/timetable', 'Timetable'], ['/attendance', 'Attendance'], ['/exams', 'Exams'],
      ['/assignments', 'Assignments'], ['/materials', 'Class materials'], ['/fees', 'Fees'], ['/library', 'Library'], ['/calendar', 'Calendar'], ['/requests', 'Leave requests'], ['/announcements', 'Announcements'], ['/users', 'Users & audit'],
      ...(role === ROLES.SUPER_ADMIN ? [['/settings', 'College settings']] : []),
    ];
  }
  if (role === ROLES.FACULTY) {
    return [
      ...common, ['/attendance', 'Attendance'], ['/exams', 'Marks entry'], ['/assignments', 'Assignments'], ['/materials', 'Class materials'], ['/library', 'Library'],
      ['/timetable', 'My timetable'], ['/calendar', 'Calendar'], ['/requests', 'My requests'], ['/announcements', 'Announcements'], ['/profile', 'My profile'],
    ];
  }
  if (role === ROLES.LIBRARIAN) {
    return [...common, ['/library', 'Library'], ['/calendar', 'Calendar'], ['/announcements', 'Announcements'], ['/profile', 'My profile']];
  }
  if (role === ROLES.PARENT) {
    return [...common, ['/attendance', 'Attendance'], ['/exams', 'Results'], ['/timetable', 'Timetable'], ['/fees', 'Fees'], ['/calendar', 'Calendar'], ['/announcements', 'Announcements'], ['/profile', 'My profile']];
  }
  return [
    ...common, ['/attendance', 'My attendance'], ['/exams', 'My results'], ['/assignments', 'Assignments'], ['/fees', 'My fees'], ['/materials', 'Class materials'], ['/library', 'Library'],
    ['/timetable', 'Timetable'], ['/calendar', 'Calendar'], ['/requests', 'My requests'], ['/announcements', 'Announcements'], ['/profile', 'My profile'],
  ];
}

// Sidebar icon and heading per page; pages missing here get the default icon and the previous heading.
const NAV_META = {
  '/dashboard': [LayoutDashboard, 'WORKSPACE'], '/students': [UsersIcon, 'ACADEMICS'], '/faculty': [UserRound, 'ACADEMICS'],
  '/academics': [BookOpen, 'ACADEMICS'], '/timetable': [Clock, 'ACADEMICS'], '/attendance': [ClipboardCheck, 'ACADEMICS'],
  '/exams': [GraduationCap, 'ACADEMICS'], '/assignments': [ClipboardList, 'ACADEMICS'], '/fees': [Wallet, 'CAMPUS LIFE'], '/materials': [FileText, 'CAMPUS LIFE'], '/library': [LibraryIcon, 'CAMPUS LIFE'],
  '/calendar': [CalendarDays, 'CAMPUS LIFE'], '/requests': [MessageSquare, 'CAMPUS LIFE'], '/announcements': [Megaphone, 'CAMPUS LIFE'],
  '/profile': [UserRound, 'CAMPUS LIFE'], '/users': [History, 'ADMINISTRATION'], '/settings': [SettingsIcon, 'ADMINISTRATION'], '/admins': [ShieldCheck, 'ADMINISTRATION'],
};

// Phones get a bottom bar with the first four of these the role can open, plus "More" for the full menu.
const AVATAR = 'inline-grid size-9 flex-none place-items-center rounded-full border text-xs font-semibold';
const TABS = { '/dashboard': 'Home', '/attendance': 'Attendance', '/exams': 'Exams', '/requests': 'Requests', '/students': 'Students', '/admins': 'Admins', '/library': 'Library' };

const SIDE_LINK = 'my-0.5 flex items-center gap-[11px] rounded-[7px] px-3 py-2.5 text-[12.5px] font-medium no-underline motion-safe:transition';
const TAB_LINK = 'grid min-h-14 min-w-0 flex-1 cursor-pointer content-center place-items-center gap-0.5 border-0 bg-transparent text-[11px] font-medium no-underline';

function Shell() {
  const { role, profile, institution, logout, has } = useCtx();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('sidebar') === 'collapsed'; } catch { return false; } });
  // Phone: the menu slides in over the page. Desktop: it hides and shows the sidebar, and the choice is remembered.
  const toggleMenu = () => {
    if (window.matchMedia('(max-width: 800px)').matches) return setOpen(true);
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem('sidebar', next ? 'collapsed' : 'open'); } catch { /* storage blocked: lasts until reload */ }
  };
  const { pathname } = useLocation();
  const admin = isAdminRole(role);
  const platform = role === ROLES.PLATFORM_ADMIN;
  const nav = navFor(role).filter(([to]) => has(to.slice(1)));
  const tabs = Object.keys(TABS).filter((to) => nav.some(([p]) => p === to)).slice(0, 4);
  const current = nav.find(([to]) => pathname === to || pathname.startsWith(`${to}/`))?.[1];
  const initials = profile.displayName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const roleName = role.replace('_', ' ').toLowerCase();
  return (
    <div className="min-h-dvh">
      <aside className={`fixed inset-y-0 left-0 z-(--z-drawer) sidebar flex w-[248px] flex-col border-r border-panel-line bg-panel px-4 pt-7 text-panel-text print:hidden ${collapsed ? 'desk:invisible desk:-translate-x-full' : ''} ${open ? '' : 'phone:-translate-x-full'} motion-safe:phone:transition-transform motion-safe:phone:duration-200`}>
        <div className="flex items-center gap-[11px] px-3 text-[19px] leading-[1.15] font-bold tracking-[-.6px] text-panel-strong"><BrandMark size={36} /><span>Techomato Colleges</span></div>
        <div className="mt-6 mb-1 flex items-center gap-2.5 rounded-[9px] border border-panel-line bg-panel-2 px-2.5 py-3">
          <span className="grid size-8 flex-none place-items-center rounded-[7px] border border-panel-edge font-bold text-panel-strong">{(institution?.name ?? 'T')[0]}</span>
          <div><strong className="block text-xs font-semibold text-panel-strong [overflow-wrap:anywhere]">{institution?.name ?? 'Platform'}</strong><small className="mt-0.5 block text-xs text-panel-muted capitalize">{roleName}</small></div>
        </div>
        <nav aria-label="Main" className="flex-1 overflow-auto pb-5 [scrollbar-color:var(--color-navy-500)_transparent] [scrollbar-width:thin]">
          {nav.map(([to, label], i) => {
            const [NavIcon = LayoutDashboard, group] = NAV_META[to] ?? [];
            const prev = NAV_META[nav[i - 1]?.[0]]?.[1];
            return (
              <div key={to}>
                {group && group !== prev && <div className="mx-3 mt-[22px] mb-2 text-[11px] font-bold tracking-[1.5px] text-panel-muted">{group}</div>}
                <NavLink to={to} onClick={() => setOpen(false)} className={({ isActive }) => `${SIDE_LINK} ${isActive ? 'bg-brand text-white shadow-[0_3px_12px_var(--shade)]' : 'text-panel-text hover:bg-panel-hover hover:text-panel-strong'}`}><NavIcon size={18} /><span>{label}</span></NavLink>
              </div>
            );
          })}
        </nav>
        <div className="flex items-center gap-2.5 border-t border-panel-line px-2.5 py-4 text-[11px] text-panel-muted">
          <span className={`${AVATAR} border-panel-line bg-panel-2 text-panel-strong`}>{initials}</span>
          <div className="min-w-0 flex-1"><strong className="block truncate text-xs font-semibold text-panel-strong">{profile.displayName}</strong>{role === ROLES.STUDENT ? <StudentClass fallback={roleName} /> : <span className="capitalize">{roleName}</span>}</div>
          <button type="button" className={`${iconBtnBase} text-panel-text hover:bg-panel-hover hover:text-panel-strong`} onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={18} /></button>
        </div>
      </aside>
      <nav className="fixed inset-x-0 bottom-0 z-(--z-tabbar) hidden border-t border-line bg-card pb-[env(safe-area-inset-bottom)] phone:flex print:hidden" aria-label="Quick links">
        {tabs.map((to) => {
          const [Glyph = LayoutDashboard] = NAV_META[to] ?? [];
          return <NavLink key={to} to={to} className={({ isActive }) => `${TAB_LINK} ${isActive ? 'font-[650] text-brand-deep' : 'text-muted'}`}><Glyph size={20} /><span className="max-w-full truncate">{TABS[to]}</span></NavLink>;
        })}
        <button type="button" onClick={() => setOpen(true)} aria-label="More pages" className={`${TAB_LINK} text-muted`}><Menu size={20} /><span>More</span></button>
      </nav>
      {open && <button type="button" className="fixed inset-0 z-(--z-overlay) hidden border-0 bg-scrim phone:block print:hidden" aria-label="Close navigation" onClick={() => setOpen(false)} />}
      <div className={`min-w-0 phone:ml-0 print:ml-0 ${collapsed ? 'desk:ml-0' : 'ml-[248px]'}`}>
      <header className="sticky top-0 z-(--z-topbar) flex min-h-[72px] items-center justify-between gap-4 border-b border-line bg-card px-8 tablet:px-6 phone:min-h-16 phone:px-3.5 print:hidden">
        <button type="button" className={iconBtn} onClick={toggleMenu} aria-label="Toggle navigation" aria-expanded={open || !collapsed}><Menu size={22} /></button>
        <div className="flex gap-3 text-xs whitespace-nowrap text-muted phone:hidden">Workspace <span className="opacity-45">/</span><strong className="font-semibold text-ink">{current ?? 'Dashboard'}</strong></div>
        <div className="flex items-center gap-2 phone:flex-1 phone:justify-end">
          {has('search') && <SearchPalette pages={nav} />}
          <ThemeToggle />
          {!platform && has('notifications') && <Bell />}
          {!admin && !platform && <Link className="ml-2 flex items-center gap-2.5 border-l border-line pl-4 text-ink no-underline" to="/profile"><span className={`${AVATAR} border-brand/20 bg-brand-soft text-brand-deep`}>{initials}</span><span className="phone:hidden"><strong className="block text-xs font-semibold whitespace-nowrap">{profile.displayName}</strong><small className="block text-xs text-muted capitalize">{roleName}</small></span></Link>}
        </div>
      </header>
      {(role === ROLES.STUDENT || role === ROLES.FACULTY) && <ClassWatcher />}
      <main className="mx-auto max-w-[1600px] px-9 pt-8 pb-12 tablet:px-6 tablet:pt-7 tablet:pb-10 phone:px-4 phone:pt-6 phone:pb-22 print:max-w-none print:p-0">
        <OfflineBanner />
        <ErrorBoundary key={pathname} onSignOut={logout}>
        <Suspense fallback={<Loading />}>
        {/* A switched-off feature has no page: its address goes to the dashboard, like one that never existed. */}
        {!has(pathname.split('/')[1]) ? <Navigate to="/dashboard" replace /> : <Routes>
          {role === ROLES.PLATFORM_ADMIN ? (
            <>
              <Route path="/dashboard" element={<Colleges />} />
              <Route path="/admins" element={<PlatformAdmins />} />
            </>
          ) : (
            <>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/timetable" element={<Timetable />} />
              <Route path="/attendance" element={<Attendance />} />
              <Route path="/exams" element={<Exams />} />
              {role !== ROLES.PARENT && <Route path="/materials" element={<Materials />} />}
              <Route path="/announcements" element={<Announcements />} />
              <Route path="/calendar" element={<Calendar />} />
              {role !== ROLES.PARENT && <Route path="/library" element={<Library />} />}
              {role !== ROLES.PARENT && role !== ROLES.LIBRARIAN && <Route path="/assignments" element={<Assignments />} />}
              {role !== ROLES.LIBRARIAN && <Route path="/fees" element={<Fees />} />}
              {(admin || role === ROLES.STUDENT || role === ROLES.FACULTY) && <Route path="/requests" element={<Requests />} />}
              {admin && <Route path="/students" element={<Students />} />}
              {admin && <Route path="/students/:id" element={<StudentDetail />} />}
              {admin && <Route path="/faculty" element={<Faculty />} />}
              {admin && <Route path="/faculty/:id" element={<FacultyDetail />} />}
              {admin && <Route path="/academics" element={<Academics />} />}
              {admin && <Route path="/users" element={<Users />} />}
              {role === ROLES.SUPER_ADMIN && <Route path="/settings" element={<Settings />} />}
              {!admin && <Route path="/profile" element={<Profile />} />}
            </>
          )}
          <Route path="*" element={<><Alert kind="error">That page does not exist.</Alert><Link to="/dashboard">Go to the dashboard</Link></>} />
        </Routes>}
        </Suspense>
        </ErrorBoundary>
      </main>
      </div>
    </div>
  );
}

export default function App() {
  const { loading, user, profile } = useCtx();
  const signedIn = !loading && user && profile;
  // The landing page (/) and sign-in (/login) are public for everyone and never wait for Firebase.
  // Every other address is the app: it waits for sign-in, and a visitor is sent to /login.
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={signedIn ? <Navigate to="/dashboard" replace /> : <Login />} />
        <Route path="*" element={loading ? <Spinner /> : signedIn ? <LiveProvider><Shell /></LiveProvider> : <Navigate to="/login" replace />} />
      </Routes>
    </Suspense>
  );
}
