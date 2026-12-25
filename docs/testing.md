# Testing

Last updated: 2026-12-26. On this date: 513 unit and screen tests and 113 rules tests passed. Every test is listed in [test-catalogue.md](test-catalogue.md).

## Run

```bash
npm test             # everything except tests/rules/, with coverage, no emulator
npm run test:rules   # tests/rules/, starts the Firestore emulator (needs Java), port 9696
npm run build
```

One file: `npx vitest run tests/semesters.test.js` (no coverage; `npm test -- <file>` would fail the thresholds).

If the rules run says the port is taken, a Java emulator from an earlier run is still running (seen on Windows). Check that its command line shows `rules-test`, then end it, or change the port in `firebase.rules-test.json`.

## Coverage

`npm test` fails when any of lines, statements, functions or branches of `src/` drops under **95%** (set in `vite.config.js`). Measured on 2026-12-26: lines and statements 99.97%, functions 99%, branches 95.62%. Branches have little room: new `if`, `?:`, `&&` or `??` paths need tests. The report is printed, and `coverage/index.html` shows each uncovered line.

If the report lists every file twice and shows about 50%, the run was started from `c:/...` with a small drive letter. Start it from `C:/...` (PowerShell does this by itself).

Do not lower a threshold or exclude a file to get a green run. Coverage shows that code ran, not that it was checked: assert on what is saved and what is shown.

[.github/workflows/test.yml](../.github/workflows/test.yml) runs `npm test`, the build and the rules tests on every pull request and every push to `master`. The tests need no `.env`: `vite.config.js` gives them a placeholder Firebase key.

## Kinds of test

| Kind | Where | Use it for |
|---|---|---|
| Pure logic | `calc.test.js`, `semesters.test.js`, `timetable.test.js` | Anything in `src/lib/calc.js` |
| Whole screens | `tests/screens/*.test.js` | What a signed-in user of each role sees, saves and is refused. Uses the harness below |
| Single parts and data code | other `tests/*.test.js` | Components and write flows. Mock `firebase/firestore`; add `// @vitest-environment jsdom` for components (see `crudpage.test.js`, `onlyonce.test.js`) |
| Security rules | `tests/rules/rules.test.js` | Every allow and every refusal. Data is seeded per test; `as('uid')` acts as a user |

Some tests guard the project itself: `backup.test.js` (every collection in the rules is in the backup list) and `hosting.test.js` (both hosts send one security policy).

## Screen test harness

`tests/helpers/` fakes only the Firebase SDK; the app's own code (providers, data helpers, live refresh) runs unchanged.

| File | Gives |
|---|---|
| `app.js` | `setup()`, `show(element, { as, path, route })`, `click`, `fill`, `submit`, `text`, `row`, `dialog`, and `afterTyping()` after filling a search box that reads from the server. **Import it before anything from `src/`** |
| `college.js` | The seeded college. Signed-in ids: `platform`, `admin`, `office`, `teacher`, `student`, `parent`, `librarian`. Today is Monday 2026-09-07 |
| `firestore.js` | In-memory Firestore: `db.seed`, `db.read`, `db.under`, and `db.failOn({ op, path, message })` to make a call fail |
| `auth.js` | In-memory Auth |

The fake does **not** check security rules or indexes. A query can pass here and be refused by real Firestore; `npm run test:rules` and a browser check cover that.

## What to test

- A new rule: one allowed case **and** the refused cases (another college, wrong role, wrong owner, deactivated user).
- A new write flow: that nothing is written when a check fails.
- A screen that reads data: a failed read shows the error (`db.failOn`) instead of crashing.
- A new dialog: add it to `tests/screens/dialogs.test.js`.
- A bug fix: a test that fails without the fix.

## Try it in a browser

There is no browser test suite in this repository. Use the emulators:

```bash
npx firebase emulators:start --only auth,firestore --project demo-erp
```
Set `VITE_USE_EMULATOR=true` (and any non-empty `VITE_FIREBASE_*` values, project id `demo-erp`), run `npm run dev`, and seed:

```bash
GCLOUD_PROJECT=demo-erp FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/seed-demo.js
```

Logins (password `Passw0rd!`): `principal@demo.test`, `teacher@demo.test`, `student@demo.test`, `librarian@demo.test`, `admin@techomato.local`.

Check each role the change affects, a phone-width screen, both themes, and the browser console.

## Before release

1. All three commands pass.
2. Run `npm run docs:tests` if tests were added, renamed or removed. It rebuilds [test-catalogue.md](test-catalogue.md) (needs Java).
3. Rules and indexes deployed before the app, if they changed.
4. After release, sign in as an admin and a student and open the screens that changed. Indexes can take minutes to build.
