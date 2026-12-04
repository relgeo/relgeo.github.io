import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workflow = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
assert.match(workflow, /fetch-depth:\s*0/, 'workspace history must be available for ancestry checks');
assert.match(workflow, /merge-base', '--is-ancestor'/, 'Pages must require the selected root to be an ancestor of accepted main');

const repository = await mkdtemp(join(tmpdir(), 'relgeo-pages-root-acceptance-'));
const git = (...args) => execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8' }).trim();

try {
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'RelGeo workflow policy test');
  git('config', 'user.email', 'workflow-policy-test@relgeo.invalid');

  await writeFile(join(repository, 'accepted.txt'), 'accepted main revision\n');
  git('add', 'accepted.txt');
  git('commit', '--quiet', '-m', 'accepted root');
  const acceptedRoot = git('rev-parse', 'HEAD');

  git('switch', '--quiet', '-c', 'unmerged');
  await writeFile(join(repository, 'unmerged.txt'), 'not accepted on main\n');
  git('add', 'unmerged.txt');
  git('commit', '--quiet', '-m', 'unmerged root');
  const unmergedRoot = git('rev-parse', 'HEAD');

  git('update-ref', 'refs/remotes/origin/main', acceptedRoot);
  const acceptedCheck = spawnSync('git', ['-C', repository, 'merge-base', '--is-ancestor', acceptedRoot, 'refs/remotes/origin/main'], { stdio: 'ignore' });
  const unmergedCheck = spawnSync('git', ['-C', repository, 'merge-base', '--is-ancestor', unmergedRoot, 'refs/remotes/origin/main'], { stdio: 'ignore' });

  assert.equal(acceptedCheck.status, 0, 'a revision already accepted on main must pass');
  assert.equal(unmergedCheck.status, 1, 'a revision on an unmerged branch must fail closed');
  process.stdout.write('Pages accepted-root policy test passed.\n');
} finally {
  await rm(repository, { recursive: true, force: true });
}
