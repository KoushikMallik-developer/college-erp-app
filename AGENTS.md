# Guide for AI agents and new developers

Techomato Colleges is a multi-tenant college management web app: React 18, Vite 5, Tailwind CSS 4, Firebase Auth and Firestore on the free Spark plan. **There is no server.** Firestore Security Rules are the backend.

## Read first

| Document | Use it for |
|---|---|
| [product.md](product.md) | What the app does, who can do what, the business rules |
| [system_design.md](system_design.md) | Architecture, data model, security, main flows, limits, deployment |
| [docs/design.md](docs/design.md) | Screens, layout and UI patterns |
| [docs/testing.md](docs/testing.md) | How to run and write tests |
| [docs/test-catalogue.md](docs/test-catalogue.md) | Every test, by file |
| [docs/plan.md](docs/plan.md) | What is built, known gaps, what to do next |
| [README.md](README.md) | Setup and first deployment |

Where these documents disagree with the code, the code wins.

## Commands

```bash
npm install
npm run dev          # needs .env (see .env.example)
npm test             # unit and screen tests with coverage (95% minimum), no emulator
npm run test:rules   # security rules, needs Java
npm run docs:tests   # rebuild docs/test-catalogue.md, needs Java
npm run build
```

## Where things are

| Change | Look in |
|---|---|
| A business rule (percentages, timetable, semesters, CSV) | `src/lib/calc.js` (pure functions, unit tested) |
| Who may read or write | `firestore.rules` |
| A screen | `src/features/<area>/` |
| Shared UI (table, form fields, modal) | `src/components/ui.jsx` |
| Shared Firestore work | `src/lib/data.js` |
| Routes and menus | `src/app/App.jsx` |
| A switchable module | `src/lib/features.js` |
| The CSV backup and college erase list | `src/lib/backup.js` |

## Rules you must keep

1. **Build college paths only with `tcol(iid, …)` and `tdoc(iid, …)`** from `src/lib/tenant.js`. `iid` comes from the signed-in user.
2. **A check in the screen is not security.** If a user must not be able to do something, put it in `firestore.rules` and add a rules test.
3. **Import from `firebase/firestore`, never from `@firebase/firestore`** (except inside `src/lib/firestore-live.js`). A Vite alias routes writes through that file so other users' pages refresh.
4. **A new collection needs:** a rule, an entry in `DATASETS` or `NOT_BACKED_UP` in `src/lib/backup.js`, and a test. A new query with several fields needs an index in `firestore.indexes.json`.
5. **Count rule lookups.** A batch allows about 20 `get`/`exists` calls. Write in small groups, as the timetable and attendance screens do.
6. **Write an audit entry** with `audit(batch, { iid, uid }, ACTION, collection, id, metadata)` in the same batch as the change. Some rules require it.
7. **Dates are `YYYY-MM-DD` strings in the college's time zone** (`useCtx().today()`). Do not use the device date.
8. **Keep reads small.** All colleges share the free daily quota. No live listeners on collections.
9. **Do not delete history.** Records that others point at are made inactive, not deleted.
10. **Never commit** `.env`, service-account keys or real student data. A service-account key must never get a `VITE_` name.

## Before you say a change is done

1. `npm test` and `npm run build` pass. `npm test` includes the 95% coverage check; do not lower it.
2. `npm run test:rules` passes if `firestore.rules` or `firestore.indexes.json` changed.
3. New logic has a test that fails when it breaks.
4. A screen change was tried on the emulators as each role it affects, including a phone-width screen.
5. The documents above still match. Update them in the same change.

Do not deploy, and do not commit or push, unless the person you work for asks.
