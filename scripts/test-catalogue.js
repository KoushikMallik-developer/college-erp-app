// Rebuilds docs/test-catalogue.md from a real run of both test suites. Needs Java for the rules tests.
// Run: npm run docs:tests
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';

mkdirSync('coverage', { recursive: true });
const results = (command, file) => {
  execSync(command, { stdio: 'inherit' }); // a failing test stops here, so the list only ever shows passing tests
  return JSON.parse(readFileSync(file, 'utf8'));
};
const unit = results('npx vitest run --reporter=json --outputFile=coverage/unit.json', 'coverage/unit.json');
const rules = results('npx firebase emulators:exec --config firebase.rules-test.json --only firestore --project rules-test "vitest run -c vitest.rules.config.js --reporter=json --outputFile=coverage/rules.json"', 'coverage/rules.json');

const section = (result) => result.testResults
  .map((f) => ({ ...f, path: relative('.', f.name).replaceAll('\\', '/') }))
  .sort((a, b) => a.path.localeCompare(b.path))
  .map(({ path, assertionResults }) => {
    const about = readFileSync(path, 'utf8').split(/\r?\n/).slice(0, 6)
      .filter((l) => l.startsWith('// ') && !l.includes('vitest-environment')).map((l) => l.slice(3)).join(' ');
    let last = '';
    const lines = assertionResults.flatMap((t) => {
      const group = t.ancestorTitles.filter(Boolean).join(' › ');
      const head = group && group !== last ? [`\n**${group}**\n`] : [];
      last = group;
      return [...head, `- ${t.title}`];
    });
    return [`\n### [${path}](../${path}) — ${assertionResults.length}\n`, ...(about ? [`${about}\n`] : []), ...lines].join('\n');
  }).join('\n');

writeFileSync('docs/test-catalogue.md', `# Test catalogue

Every test in the repository, by file. All of them passed on ${new Date().toISOString().slice(0, 10)}: **${unit.numPassedTests} unit and screen tests** and **${rules.numPassedTests} security rules tests**.

Do not edit by hand: \`npm run docs:tests\` rebuilds this file. Run it when you add, rename or remove tests. How to run and write tests: [testing.md](testing.md).

## Unit and screen tests (\`npm test\`)

\`tests/screens/\` runs whole screens on an in-memory stand-in for Firebase. It does not check security rules or indexes; the rules tests do the rules.
${section(unit)}

## Security rules tests (\`npm run test:rules\`)
${section(rules)}
`);
