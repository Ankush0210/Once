// Secret scan over every file git knows about (tracked + untracked, not ignored).
// Exit 1 with file:line for each finding. A line containing "check-secrets: allow" is skipped
// (use only for invented test vectors that must look like secrets).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface Finding {
  file: string;
  line: number;
  rule: string;
  preview: string;
}

const ALLOW_MARKER = 'check-secrets: allow';

const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|avif|woff2?|ttf|otf|eot|zip|gz|tgz|pdf|mp4|webm|mov|mp3|wav)$/i;

const KEY_FILE = /\.(pem|p12|pfx|jks|keystore)$/i;

// Values that are obviously not real secrets.
const PLACEHOLDER = /^(<.*>|\$.*|%.*|x{3,}|\.{3}.*|\*+|''|"")$|your[-_ ]|change[-_]?me|replace[-_]?me|placeholder|example|dummy|fake|test|demo|mock|sample|redacted/i;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const LINE_RULES: { rule: string; re: RegExp }[] = [
  { rule: 'private-key', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/ },
  { rule: 'service-account-json', re: /"type"\s*:\s*"service_account"/ },
  { rule: 'service-account-json', re: /"private_key(?:_id)?"\s*:\s*"[^"]{8,}/ },
  { rule: 'appcheck-debug-token', re: new RegExp(`(?:appcheck_debug(?:_token)?|debug_?token)["']?\\s*[:=]\\s*["'\`]?${UUID}`, 'i') },
  { rule: 'google-api-key', re: /AIza[0-9A-Za-z_-]{35}/ },
  { rule: 'google-oauth-secret', re: /GOCSPX-[A-Za-z0-9_-]{20,}/ },
  { rule: 'google-oauth-token', re: /ya29\.[0-9A-Za-z_-]{20,}/ },
  { rule: 'openai-style-key', re: /(?<![A-Za-z0-9_-])sk-(?:proj-)?[A-Za-z0-9_-]{20,}/ },
  { rule: 'stripe-live-key', re: /(?:sk|rk)_live_[0-9A-Za-z]{16,}/ },
  { rule: 'github-token', re: /gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}/ },
  { rule: 'slack-token', re: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
  { rule: 'aws-access-key', re: /AKIA[0-9A-Z]{16}/ },
];

// .env-style assignment of a non-empty secret-looking variable.
const ENV_ASSIGN = /^\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS?)\s*=\s*(\S+)/;

// key = "long random value" in code, JSON or YAML.
const GENERIC = /(?:api[_-]?key|secret|token|passw(?:or)?d|access[_-]?key)["']?\s*[:=]\s*["'`]([A-Za-z0-9_\-+/=.]{20,})["'`]/i;

// The public Firebase web apiKey may sit in .env.example only.
function isAllowedFirebaseWebKey(file: string, line: string): boolean {
  return basename(file) === '.env.example' && /^\s*VITE_FIREBASE_API_KEY\s*=/.test(line);
}

export function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

function looksRandom(value: string): boolean {
  return /[a-z]/i.test(value) && /\d/.test(value) && entropy(value) >= 3.5 && !PLACEHOLDER.test(value);
}

function mask(s: string): string {
  const t = s.trim();
  return t.length <= 12 ? t : `${t.slice(0, 12)}…`;
}

export function scanFileName(file: string): Finding[] {
  const name = basename(file);
  if (/^\.env(\..+)?$/.test(name) && name !== '.env.example') {
    return [{ file, line: 1, rule: 'env-file', preview: 'env files must not be committed' }];
  }
  if (KEY_FILE.test(name)) return [{ file, line: 1, rule: 'key-file', preview: 'key material must not be committed' }];
  return [];
}

export function scanText(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.includes(ALLOW_MARKER)) return;
    const add = (rule: string, preview: string) => findings.push({ file, line: i + 1, rule, preview: mask(preview) });

    for (const { rule, re } of LINE_RULES) {
      const m = re.exec(line);
      if (!m) continue;
      if (rule === 'google-api-key' && isAllowedFirebaseWebKey(file, line)) continue;
      add(rule, m[0]);
    }
    const env = ENV_ASSIGN.exec(line);
    if (env?.[1] && !PLACEHOLDER.test(env[1]) && !isAllowedFirebaseWebKey(file, line)) add('env-assignment', env[0]);
    const gen = GENERIC.exec(line);
    if (gen?.[1] && looksRandom(gen[1])) add('high-entropy-secret', gen[0]);
  });
  return findings;
}

export function listRepoFiles(root: string): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root });
  return out.toString('utf8').split('\0').filter(Boolean);
}

export function readText(path: string): string | null {
  if (BINARY_EXT.test(path) || !existsSync(path)) return null;
  const buf = readFileSync(path);
  if (buf.subarray(0, 8000).includes(0)) return null;
  return buf.toString('utf8');
}

function main(): void {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const findings: Finding[] = [];
  const files = listRepoFiles(root);
  for (const file of files) {
    findings.push(...scanFileName(file));
    const text = readText(join(root, file));
    if (text !== null) findings.push(...scanText(file, text));
  }
  if (findings.length === 0) {
    console.log(`check-secrets: ${files.length} files scanned, no secrets found.`);
    return;
  }
  for (const f of findings) console.error(`${f.file}:${f.line}  ${f.rule}  ${f.preview}`);
  console.error(`check-secrets: ${findings.length} finding(s). Remove them, or mark invented test vectors with "${ALLOW_MARKER}".`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
