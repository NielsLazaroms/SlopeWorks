// The content step of .github/workflows/deploy-cluster.yml (deploy/README.md):
//   1. upload this commit's content files (public/mn-config.json5, public/assets/i18n/*.json) to
//      MnWebManager as the site's base. With deploy/content-pulled.json (the fingerprint of the
//      owner's version the developer last pulled) the manager refuses it (409) when this commit
//      changes a text the owner changed after that pull: then this fails before anything is
//      built, listing those texts. Without that file the owner's wording wins where both changed;
//   2. fetch what visitors get now (the owner's edits over that base) into deploy/.out/content,
//      which the Dockerfile prerenders instead of the repository's files.
// Writes `content` (that folder) and `hash` (of its files, for the image tag) to $GITHUB_OUTPUT.
// Env: MN_DEPLOY_TOKEN (required), KEEP_OWNER=true, MANAGER_URL, CONTENT_URL.
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const repo = join(import.meta.dirname, '..');
const manager = (process.env.MANAGER_URL || 'https://mnwebmanager.mn-platform.tech').replace(/\/$/, '');
const contentUrl = (process.env.CONTENT_URL || 'https://content.mn-platform.tech/sites/slopeworks').replace(/\/$/, '');
const slug = contentUrl.split('/').pop();
const token = process.env.MN_DEPLOY_TOKEN;
const keepOwner = process.env.KEEP_OWNER === 'true';

function fail(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}

if (!token) fail('the secret MN_DEPLOY_TOKEN is not set (the site’s deploy token from the manager)');

const show = (v) => {
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > 80 ? `${t.slice(0, 77)}...` : t;
};
const listConflicts = (conflicts) => {
  for (const k of conflicts ?? []) {
    console.log(`  ${k.path}: ${k.keys.join('.')}`);
    console.log(`    owner:  ${show(k.owner)}`);
    console.log(`    commit: ${show(k.developer)}`);
  }
};

const publicDir = join(repo, 'public');
const paths = [
  'mn-config.json5',
  ...readdirSync(join(publicDir, 'assets/i18n'))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => `assets/i18n/${f}`),
];
const files = Object.fromEntries(paths.map((p) => [p, readFileSync(join(publicDir, p), 'utf8')]));
const pulledFile = join(repo, 'deploy/content-pulled.json');
const pulled = existsSync(pulledFile) ? JSON.parse(readFileSync(pulledFile, 'utf8')) : null;

console.log(`uploading the base content to ${manager} (${slug})`);
const res = await fetch(`${manager}/api/sites/${slug}/base`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ files, pulled, keepOwner }),
  signal: AbortSignal.timeout(30_000),
});
const answer = await res.json().catch(() => null);
if (res.status === 409) {
  console.log('The owner changed these texts after the last pull, and this commit changes them too:');
  listConflicts(answer?.conflicts);
  fail(
    'Nothing was uploaded or built. Take the owner’s wording from the manager, settle these texts in the files and push again; ' +
      'or run this workflow by hand with "keep owner" to keep the owner’s wording for them.',
  );
}
if (!res.ok) fail(`uploading the base to the manager answered ${res.status}`);
if (answer?.updated) console.log(`::notice::${answer.updated} text(s) now show this commit's wording (version ${answer.version})`);
if (answer?.conflicts?.length) {
  console.log(`::warning::keep owner: ${answer.conflicts.length} text(s) keep the owner's wording although this commit changes them`);
  listConflicts(answer.conflicts);
}

const dir = join(repo, 'deploy/.out/content');
rmSync(dir, { recursive: true, force: true });
const sums = [];
for (const p of paths) {
  const got = await fetch(`${contentUrl}/${p}`, { signal: AbortSignal.timeout(15_000) });
  if (got.status !== 200) fail(`fetching ${contentUrl}/${p} answered ${got.status}; the upload just succeeded, so the manager should serve it`);
  const bytes = Buffer.from(await got.arrayBuffer());
  mkdirSync(dirname(join(dir, p)), { recursive: true });
  writeFileSync(join(dir, p), bytes);
  sums.push(createHash('sha256').update(bytes).digest('hex'));
}
const hash = createHash('sha256').update(sums.join('')).digest('hex').slice(0, 8);
console.log(`building with the published content from ${contentUrl}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `content=${dir}\nhash=${hash}\n`);
