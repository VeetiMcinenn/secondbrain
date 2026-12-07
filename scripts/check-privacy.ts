// Privacy check: fails when personal data, databases or credentials are tracked
// by git. Runs in CI and in `npm run check`; the pre-commit hook in
// .githooks/pre-commit applies the same rules to staged changes.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BLOCKED_PATH = /^(data|demo-data|backups)\/|\.(db|db-wal|db-shm|db-journal|sqlite|sqlite3)$|(^|\/)\.env($|\.)/;
const ALLOWED_PATH = /(^|\/)\.env\.example$/;
const SECRET =
  /sk-ant-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{32,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|gho_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const SKIP_CONTENT = new Set(['scripts/check-privacy.ts', '.githooks/pre-commit']);
const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?)$/i;

let files: string[];
try {
  files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
} catch (err) {
  console.error(`Privacy check could not run git: ${(err as Error).message}`);
  process.exit(1);
}
const problems: string[] = [];

for (const file of files) {
  if (BLOCKED_PATH.test(file) && !ALLOWED_PATH.test(file)) {
    problems.push(`personal data or secret file is tracked: ${file}`);
  }
  if (SKIP_CONTENT.has(file) || BINARY.test(file)) continue;
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue; // deleted in the working tree
  }
  if (SECRET.test(text)) problems.push(`possible credential in: ${file}`);
}

const gitignore = readFileSync('.gitignore', 'utf8');
for (const rule of ['/data/', '/demo-data/', '/backups/', '.env', '*.db']) {
  if (!gitignore.split(/\r?\n/).includes(rule)) problems.push(`.gitignore is missing the rule "${rule}"`);
}

if (problems.length > 0) {
  console.error('Privacy check FAILED:\n' + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log(`Privacy check passed (${files.length} tracked files).`);
