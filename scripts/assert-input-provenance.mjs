import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const websiteRoot = process.cwd();
const workspaceRoot = resolve(websiteRoot, '..');
const baselinePath = process.env.RELGEO_INTEGRATION_BASELINE ?? join(workspaceRoot, 'docs/integration-baseline.json');
const shouldWrite = process.argv.includes('--write');
const strict = process.argv.includes('--strict');
const pagesMode = process.argv.includes('--pages');

function revisionAt(path, environmentVariable) {
  const providedRevision = process.env[environmentVariable];
  if (providedRevision) return providedRevision;
  return execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
const baselineByPath = new Map((baseline?.submodules ?? []).map((entry) => [entry.path, entry.revision]));
const observed = {
  website: revisionAt(websiteRoot, 'RELGEO_WEBSITE_REVISION'),
  playground: revisionAt(process.env.RELGEO_PLAYGROUND_ROOT ?? join(workspaceRoot, 'playground'), 'RELGEO_PLAYGROUND_REVISION'),
  spec: revisionAt(process.env.RELGEO_SPEC_ROOT ?? join(workspaceRoot, 'spec'), 'RELGEO_SPEC_REVISION'),
};
const candidateSite = process.env.RELGEO_PAGES_CANDIDATE === 'true';
const deployment = {
  siteUrl: process.env.RELGEO_DOCS_SITE_URL ?? 'http://localhost:4321',
  basePath: process.env.RELGEO_DOCS_BASE ?? '/',
  environment: process.env.RELGEO_DOCS_REQUIRE_PUBLIC_URL === '1' ? 'pages-public' : 'local-or-unverified',
};

const comparisons = [
  {
    path: 'relgeo.github.io',
    observed: observed.website,
    baseline: baselineByPath.get('relgeo.github.io') ?? null,
  },
  {
    path: 'playground',
    observed: observed.playground,
    baseline: baselineByPath.get('playground') ?? null,
  },
  {
    path: 'spec',
    observed: observed.spec,
    baseline: baselineByPath.get('spec') ?? null,
  },
];

const mismatches = comparisons.flatMap((entry) => {
  const issues = [];
  if (!/^[0-9a-f]{40}$/.test(entry.observed)) {
    issues.push(`${entry.path}: working-tree revision is missing or invalid`);
  }
  if (!/^[0-9a-f]{40}$/.test(entry.baseline ?? '')) {
    issues.push(`${entry.path}: accepted baseline revision is missing or invalid`);
  } else if (entry.observed !== entry.baseline) {
    const allowedCandidate = entry.path === 'relgeo.github.io' && candidateSite;
    if (!allowedCandidate) issues.push(`${entry.path}: checked-out revision ${entry.observed} differs from accepted baseline ${entry.baseline}`);
  }
  return issues;
});

const report = {
  schemaVersion: 3,
  mode: pagesMode ? 'pages-inputs' : 'workspace-baseline',
  synchronized: mismatches.length === 0,
  baselinePath: 'docs/integration-baseline.json',
  workspaceRevision: process.env.RELGEO_WORKSPACE_REVISION ?? null,
  baselinePreparationRevision: baseline.rootRevision ?? null,
  deployment,
  candidateSite,
  revisions: comparisons,
  mismatches,
};

if (shouldWrite) {
  await mkdir(join(websiteRoot, 'dist'), { recursive: true });
  await writeFile(join(websiteRoot, 'dist/relgeo-provenance.json'), `${JSON.stringify(report, null, 2)}\n`);
}

console.log(JSON.stringify(report, null, 2));
if (strict && mismatches.length > 0) process.exitCode = 1;
