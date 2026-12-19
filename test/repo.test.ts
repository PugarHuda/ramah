import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { applyEdit, listHtml, prepareRepo, prBody, runRepo, serveStatic } from '../src/repo.ts';
import { contrastRatio } from '../src/contrast.ts';
import { type Llm, type Msg, msgText } from '../src/llm.ts';
import type { RunJson } from '../src/types.ts';

const fixtureSite = path.resolve('test/fixtures/site');

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-repo-'));
  const site = path.join(dir, 'site');
  fs.cpSync(fixtureSite, site, { recursive: true });
  git(site, ['init']);
  git(site, ['config', 'user.name', 'Ramah Test']);
  git(site, ['config', 'user.email', 'ramah@example.invalid']);
  git(site, ['add', '-A']);
  git(site, ['commit', '-m', 'initial']);
  return site;
}

function lastUser(messages: Msg[]): string {
  return msgText([...messages].reverse().find((m) => m.role === 'user'));
}

function openingTag(html: string): string {
  const m = html.match(/^<[a-zA-Z0-9-]+(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>/);
  return m ? m[0] : html;
}

function fakeRepoLlm(): Llm {
  return async (messages) => {
    const content = lastUser(messages);
    const rule = content.match(/Rule: (\S+)/)?.[1] ?? 'unknown';
    const html = content.match(/Element HTML: (.*)/)?.[1] ?? '';
    const file = content.match(/^File: (.+)$/m)?.[1] ?? '';
    const hint = content.match(/^Hint: (.+)$/m)?.[1] ?? '';
    const open = openingTag(html);
    let replace = open;
    if (hint) {
      const color = hint.match(/color:(#[0-9a-f]{6})/)?.[1] ?? '#000000';
      replace = open.replace(/>$/, ` style="color:${color}">`);
    } else if (rule === 'image-alt') {
      replace = open.replace(/>$/, ' alt="Bakery photo">');
    } else if (rule === 'button-name') {
      replace = open.replace(/>$/, ' aria-label="Open menu">');
    } else if (rule === 'link-name') {
      replace = open.replace(/>$/, ' aria-label="Home">');
    } else if (rule === 'label') {
      replace = open.replace(/>$/, ' aria-label="Email">');
    } else if (rule === 'html-has-lang') {
      replace = '<html lang="en">';
    }
    return {
      text: JSON.stringify({
        file,
        search: open,
        replace,
        explanation: `fix ${rule}`,
        confidence: 'high',
        needs_human_reason: null,
      }),
      model: `fake-${rule}`,
    };
  };
}

function rawGet(url: string, rawPath: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: u.hostname, port: u.port, path: rawPath }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('applyEdit requires exactly one match', () => {
  const edit = (search: string) => ({
    file: 'a.html',
    search,
    replace: 'X',
    explanation: '',
    confidence: 'high' as const,
    needs_human_reason: null,
  });
  const none = applyEdit('<p>hello</p>', edit('missing'));
  assert.equal(none.ok, false);
  assert.match((none as any).reason, /found 0/);
  const twice = applyEdit('<p>a</p><p>a</p>', edit('a'));
  assert.equal(twice.ok, false);
  assert.match((twice as any).reason, /found 2/);
  const ok = applyEdit('<p>hello</p>', edit('<p>hello</p>'));
  assert.equal(ok.ok, true);
  assert.equal((ok as any).text, 'X');
});

test('serveStatic refuses traversal and serves css with the right mime', async () => {
  const srv = await serveStatic(fixtureSite);
  try {
    const trav = await rawGet(srv.baseUrl, '/..%2fpackage.json');
    assert.equal(trav.status, 403);
    const enc = await rawGet(srv.baseUrl, '/..%5cpackage.json');
    if (process.platform === 'win32') assert.equal(enc.status, 403);
    const css = await rawGet(srv.baseUrl, '/css/style.css');
    assert.equal(css.status, 200);
    assert.match(css.headers['content-type'] ?? '', /text\/css/);
    const home = await rawGet(srv.baseUrl, '/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'] ?? '', /text\/html/);
  } finally {
    await srv.close();
  }
});

test('listHtml finds html files and skips node_modules and .git', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-list-'));
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'b.html'), '');
  fs.writeFileSync(path.join(dir, 'sub', 'a.html'), '');
  fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'n.html'), '');
  fs.writeFileSync(path.join(dir, '.git', 'g.html'), '');
  assert.deepEqual(listHtml(dir), ['b.html', 'sub/a.html']);
});

test('prepareRepo rejects a dirty working tree', async () => {
  const site = makeRepo();
  fs.appendFileSync(path.join(site, 'index.html'), '\n<!-- dirty -->\n');
  await assert.rejects(() => prepareRepo(site), /working tree not clean/);
});

test('runRepo fixes the fixture site end to end', async () => {
  const site = makeRepo();
  const base = git(site, ['symbolic-ref', '--short', 'HEAD']);
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  try {
    const run = await runRepo({ input: site, llm: fakeRepoLlm() });

    const css = fs.readFileSync(path.join(site, 'css/style.css'), 'utf8');
    const color = css.match(/color:\s*(#[0-9a-fA-F]{6})/)?.[1];
    assert.ok(color, `expected a hex color in style.css, got: ${css}`);
    assert.ok(contrastRatio(color!, '#ffffff') >= 4.5, `contrast ${contrastRatio(color!, '#ffffff')} for ${color}`);

    assert.equal(run.mode, 'repo');
    assert.equal(run.metrics.remaining, 0);
    assert.equal(run.metrics.before, run.metrics.fixed + run.metrics.remaining);
    assert.equal(run.metrics.newViolations, 0);
    assert.ok(run.metrics.toReview > 0);
    assert.equal(run.prUrl, undefined);
    assert.match(run.diff ?? '', /style\.css/);

    assert.match(git(site, ['branch', '--show-current']), /^ramah\/fixes-\d{8}$/);
    assert.equal(git(site, ['rev-list', '--count', `${base}..HEAD`]), '1');
    assert.ok(fs.existsSync(path.join(caller, 'ramah.patch')));
    assert.match(fs.readFileSync(path.join(caller, 'ramah.patch'), 'utf8'), /style\.css/);

    assert.equal(run.events[0].type, 'scan');
    assert.equal(run.events[run.events.length - 1].type, 'final');
  } finally {
    process.chdir(orig);
  }
});

test('runRepo --vision sends a screenshot for image jobs and records usage', async () => {
  const site = makeRepo();
  fs.writeFileSync(
    path.join(site, 'photo.html'),
    `<!doctype html><html lang="en"><head><title>Photo</title></head><body><main><h1>Photo</h1>` +
      `<img src="photo.png" width="40" height="40"></main></body></html>`,
  );
  // 1×1 tan PNG
  fs.writeFileSync(
    path.join(site, 'photo.png'),
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYcPw/AAWIAsH0ObkLAAAAAElFTkSuQmCC', 'base64'),
  );
  git(site, ['add', '-A']);
  git(site, ['commit', '-m', 'photo']);
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  const seen: string[] = [];
  const inner = fakeRepoLlm();
  const llm: Llm = async (messages) => {
    const user = [...messages].reverse().find((m) => m.role === 'user')!;
    if (/photo\.html/.test(msgText(user))) seen.push(Array.isArray(user.content) ? 'image' : 'text');
    return { ...(await inner(messages)), tokensIn: 10, tokensOut: 2 };
  };
  try {
    const run = await runRepo({ input: site, llm, vision: true });
    const photo = run.jobs.find((j) => j.job.nodes[0].page === 'photo.html' && j.job.ruleId === 'image-alt');
    assert.ok(photo, 'image-alt job on photo.html');
    assert.ok(seen.includes('image'), `expected an image message, got ${seen}`);
    assert.match(photo!.accepted?.model ?? '', /\+vision$/, JSON.stringify({ status: photo!.status, reason: photo!.reason, attempts: photo!.attempts }));
    assert.ok(run.usage && run.usage.calls > 0);
    assert.equal(run.usage!.tokensIn, run.usage!.calls * 10);
  } finally {
    process.chdir(orig);
  }
});

test('runRepo edits an inline <style> without corrupting the HTML', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-inline-'));
  const site = path.join(dir, 'site');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(
    path.join(site, 'index.html'),
    '<!doctype html>\n<html lang="en">\n<head><title>Inline</title>\n<style>.muted { color: #999999; }\n</style></head>\n<body><main><h1>Hello</h1><p class="muted">Open daily</p></main></body></html>\n',
  );
  git(site, ['init']);
  git(site, ['config', 'user.name', 'Ramah Test']);
  git(site, ['config', 'user.email', 'ramah@example.invalid']);
  git(site, ['add', '-A']);
  git(site, ['commit', '-m', 'initial']);
  await withCallerDir(async () => {
    const run = await runRepo({ input: site, llm: fakeRepoLlm() });
    const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
    assert.match(html, /<title>Inline<\/title>/);
    assert.match(html, /<style>\.muted \{ color: #[0-9a-fA-F]{6}; \}\n<\/style>/);
    const color = html.match(/color:\s*(#[0-9a-fA-F]{6})/)?.[1];
    assert.ok(color && contrastRatio(color, '#ffffff') >= 4.5, html);
    assert.equal(run.metrics.remaining, 0);
    const cj = run.jobs.find((j) => j.job.ruleId === 'color-contrast');
    assert.ok(cj);
    assert.equal(cj.status, 'review');
    assert.equal(cj.accepted?.edit?.file, 'index.html');
  });
});

test('prBody contains the before→after table and the needs-human section', () => {
  const run: RunJson = {
    version: 1,
    mode: 'repo',
    target: 'site',
    startedAt: new Date().toISOString(),
    events: [],
    jobs: [
      {
        job: {
          id: 'image-alt-0',
          ruleId: 'image-alt',
          nodes: [
            {
              ruleId: 'image-alt',
              impact: 'critical',
              description: '',
              helpUrl: '',
              target: 'img.hero',
              html: '<img class="hero">',
              failureSummary: '',
              page: 'index.html',
            },
          ],
        },
        status: 'review',
        reviewLabel: 'review suggested',
        attempts: [{ n: 1, model: 'glm-5p3', ms: 100 }],
        accepted: {
          n: 1,
          model: 'glm-5p3',
          ms: 100,
          explanation: 'added alt text',
          edit: { file: 'index.html', search: '<img class="hero">', replace: '<img class="hero" alt="Bread">', explanation: 'added alt text', confidence: 'high', needs_human_reason: null },
        },
      },
      {
        job: {
          id: 'link-name-1',
          ruleId: 'link-name',
          nodes: [
            {
              ruleId: 'link-name',
              impact: 'serious',
              description: '',
              helpUrl: '',
              target: 'a',
              html: '<a href="/"></a>',
              failureSummary: '',
              page: 'about.html',
            },
          ],
        },
        status: 'needs_human',
        reason: 'all attempts rejected',
        attempts: [],
      },
    ],
    metrics: {
      before: 2,
      fixed: 1,
      toReview: 1,
      remaining: 1,
      rejectedAttempts: 0,
      newViolations: 0,
      byImpact: {
        critical: { before: 1, after: 0 },
        serious: { before: 1, after: 1 },
        moderate: { before: 0, after: 0 },
        minor: { before: 0, after: 0 },
      },
      ms: 100,
    },
    beforeHtml: '',
    afterHtml: '',
  };
  const body = prBody(run);
  assert.match(body, /\| Impact \| Before \| After \|/);
  assert.match(body, /\| critical \| 1 \| 0 \|/);
  assert.match(body, /\| \*\*Total\*\* \| \*\*2\*\* \| \*\*1\*\* \|/);
  assert.match(body, /### Fixed changes/);
  assert.match(body, /index\.html/);
  assert.match(body, /glm-5p3/);
  assert.match(body, /### Needs human review/);
  assert.match(body, /all attempts rejected/);
  assert.match(body, /Generated by Ramah — every fix re-verified with axe-core/);
});

function setupPrRepo(): { site: string; remote: string } {
  const site = makeRepo();
  const base = git(site, ['symbolic-ref', '--short', 'HEAD']);
  const remote = path.join(path.dirname(site), 'remote.git');
  execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' });
  git(site, ['remote', 'add', 'origin', remote]);
  git(site, ['push', '-u', 'origin', base]);
  return { site, remote };
}

function withCallerDir<T>(fn: () => Promise<T>): Promise<T> {
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  return fn().finally(() => process.chdir(orig));
}

test('runRepo with --pr refuses to push without write access', async () => {
  const { site, remote } = setupPrRepo();
  const calls: string[][] = [];
  await withCallerDir(async () => {
    await assert.rejects(
      () =>
        runRepo({
          input: site,
          llm: fakeRepoLlm(),
          pr: true,
          gh: (args) => {
            calls.push(args);
            return JSON.stringify({ viewerPermission: 'READ', defaultBranchRef: { name: 'main' }, nameWithOwner: 'example/site' });
          },
        }),
      (e: any) => e.exitCode === 2 && /You don't have push access/.test(e.message),
    );
    const branches = execFileSync('git', ['--git-dir', remote, 'branch', '--list', 'ramah/*'], { encoding: 'utf8' }).trim();
    assert.equal(branches, '');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].slice(0, 2), ['repo', 'view']);
  });
});

test('runRepo with --pr pushes and opens a PR when gh reports WRITE', async () => {
  const { site } = setupPrRepo();
  const base = git(site, ['symbolic-ref', '--short', 'HEAD']);
  const calls: string[][] = [];
  let prBodyText = '';
  await withCallerDir(async () => {
    const run = await runRepo({
      input: site,
      llm: fakeRepoLlm(),
      pr: true,
      gh: (args) => {
        calls.push(args);
        if (args[0] === 'repo') {
          return JSON.stringify({ viewerPermission: 'WRITE', defaultBranchRef: { name: base }, nameWithOwner: 'example/site' });
        }
        const i = args.indexOf('--body-file');
        prBodyText = fs.readFileSync(args[i + 1], 'utf8');
        return 'https://github.com/example/site/pull/1\n';
      },
    });
    assert.equal(run.prUrl, 'https://github.com/example/site/pull/1');
    const heads = git(site, ['ls-remote', '--heads', 'origin']);
    const branch = heads.match(/refs\/heads\/(ramah\/fixes-\d{8})/)?.[1];
    assert.ok(branch, `expected pushed branch, got: ${heads}`);
    // repo view, pr create, then housekeeping: label create, pr edit --add-label, pr list
    assert.deepEqual(calls[1].slice(0, 2), ['pr', 'create']);
    assert.deepEqual(calls.slice(2).map((c) => c.slice(0, 2).join(' ')), ['label create', 'pr edit', 'pr list']);
    const arg = (flag: string) => calls[1][calls[1].indexOf(flag) + 1];
    assert.equal(arg('--head'), branch);
    assert.equal(arg('--base'), base);
    assert.equal(arg('--repo'), 'example/site');
    assert.match(prBodyText, /Generated by Ramah/);
  });
});

test('runRepo with --pr re-run on the same day pushes over a diverged branch with force-with-lease', async () => {
  const { site, remote } = setupPrRepo();
  const base = git(site, ['symbolic-ref', '--short', 'HEAD']);
  const ghMock = (args: string[]) => {
    if (args[0] === 'repo') {
      return JSON.stringify({ viewerPermission: 'WRITE', defaultBranchRef: { name: base }, nameWithOwner: 'example/site' });
    }
    return 'https://github.com/example/site/pull/1\n';
  };
  await withCallerDir(async () => {
    const first = await runRepo({ input: site, llm: fakeRepoLlm(), pr: true, gh: ghMock });
    assert.ok(first.prUrl);
    const branch = git(site, ['branch', '--show-current']);
    // Simulate an earlier same-day run whose branch on the remote has diverged.
    git(site, ['checkout', base]);
    git(site, ['checkout', '-B', branch]);
    fs.appendFileSync(path.join(site, 'index.html'), '\n<!-- earlier run -->\n');
    git(site, ['add', '-A']);
    git(site, ['commit', '-m', 'earlier run']);
    git(site, ['push', '--force', 'origin', branch]);
    git(site, ['checkout', base]);

    const second = await runRepo({ input: site, llm: fakeRepoLlm(), pr: true, gh: ghMock });
    assert.equal(second.prUrl, 'https://github.com/example/site/pull/1');
    const localHead = git(site, ['rev-parse', 'HEAD']);
    const remoteHead = execFileSync('git', ['--git-dir', remote, 'rev-parse', `refs/heads/${branch}`], { encoding: 'utf8' }).trim();
    assert.equal(remoteHead, localHead);
  });
});

test('runRepo with --pr reports the existing PR when gh pr create says one already exists', async () => {
  const { site } = setupPrRepo();
  const base = git(site, ['symbolic-ref', '--short', 'HEAD']);
  const calls: string[][] = [];
  await withCallerDir(async () => {
    const run = await runRepo({
      input: site,
      llm: fakeRepoLlm(),
      pr: true,
      gh: (args) => {
        calls.push(args);
        if (args[0] === 'repo') {
          return JSON.stringify({ viewerPermission: 'WRITE', defaultBranchRef: { name: base }, nameWithOwner: 'example/site' });
        }
        if (args[0] === 'pr' && args[1] === 'create') {
          const err = new Error('Command failed: gh pr create') as Error & { stderr?: string };
          err.stderr = 'a pull request for branch "ramah/fixes-20261219" into branch "main" already exists';
          throw err;
        }
        if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ url: 'https://github.com/example/site/pull/7' });
        throw new Error(`unexpected gh ${args.join(' ')}`);
      },
    });
    assert.equal(run.prUrl, 'https://github.com/example/site/pull/7');
    const view = calls.find((a) => a[0] === 'pr' && a[1] === 'view');
    assert.ok(view, 'expected gh pr view to be called');
    assert.deepEqual(view.slice(2), [git(site, ['branch', '--show-current']), '--json', 'url']);
  });
});

test('runRepo with --pr surfaces gh stderr when pr create fails', async () => {
  const { site } = setupPrRepo();
  const base = git(site, ['symbolic-ref', '--short', 'HEAD']);
  await withCallerDir(async () => {
    await assert.rejects(
      () =>
        runRepo({
          input: site,
          llm: fakeRepoLlm(),
          pr: true,
          gh: (args) => {
            if (args[0] === 'repo') {
              return JSON.stringify({ viewerPermission: 'WRITE', defaultBranchRef: { name: base }, nameWithOwner: 'example/site' });
            }
            const err = new Error('Command failed: gh pr create') as Error & { stderr?: string };
            err.stderr = 'aborted: you must first push the current branch to a remote, or use the --head flag';
            throw err;
          },
        }),
      /aborted: you must first push the current branch to a remote/,
    );
  });
});

test('runRepo --pr on an already clean site succeeds without a PR (scheduled bot)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-clean-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html lang="en"><head><title>Clean</title></head><body><main><h1>Clean</h1><p>All good.</p></main></body></html>');
  git(dir, ['init']);
  git(dir, ['config', 'user.name', 'Ramah Test']);
  git(dir, ['config', 'user.email', 'ramah@example.invalid']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'clean']);
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  try {
    const calls: string[][] = [];
    const gh = (a: string[]) => {
      calls.push(a);
      if (a[0] === 'pr' && a[1] === 'list') return JSON.stringify([{ number: 7, headRefName: 'ramah/fixes-20261201' }, { number: 9, headRefName: 'feature/x' }]);
      return '';
    };
    const run = await runRepo({ input: dir, llm: fakeRepoLlm(), pr: true, gh });
    assert.equal(run.metrics.before, 0);
    assert.equal(run.prUrl, undefined);
    assert.equal(calls.filter((a) => a[0] === 'pr' && a[1] === 'create').length, 0);
    assert.deepEqual(run.closedPrs, [7], 'old Ramah PR closed, unrelated PR left alone');
  } finally {
    process.chdir(orig);
  }
});

test('applyDecisions reverts rejected fixes, re-scans and amends the commit', async () => {
  const { applyDecisions } = await import('../src/decisions.ts');
  const site = makeRepo();
  const base = git(site, ['symbolic-ref', '--short', 'HEAD']);
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  try {
    const run = await runRepo({ input: site, llm: fakeRepoLlm() });
    const img = run.jobs.find((j) => j.job.ruleId === 'image-alt' && j.accepted)!;
    assert.ok(img, 'an accepted image-alt fix');
    const page = img.accepted!.edit!.file;
    assert.ok(fs.readFileSync(path.join(site, page), 'utf8').includes(img.accepted!.edit!.replace));
    const res = await applyDecisions({
      run,
      decisions: { version: 1, target: run.target, startedAt: run.startedAt, decisions: { [img.job.id]: { verdict: 'reject', ruleId: 'image-alt', model: img.accepted!.model } } },
    });
    assert.deepEqual(res.reverted, [img.job.id]);
    assert.ok(!fs.readFileSync(path.join(site, page), 'utf8').includes(img.accepted!.edit!.replace));
    assert.equal(res.run.metrics.remaining, run.metrics.remaining + img.job.nodes.length);
    assert.equal(res.run.jobs.find((j) => j.job.id === img.job.id)!.reason, 'rejected by reviewer');
    assert.equal(git(site, ['rev-list', '--count', `${base}..HEAD`]), '1', 'commit amended, not added');
    await assert.rejects(
      applyDecisions({ run, decisions: { version: 1, target: 'other', startedAt: run.startedAt, decisions: {} } }),
      /different run/,
    );
  } finally {
    process.chdir(orig);
  }
});

test('closeRamahPrs closes superseded Ramah PRs only', async () => {
  const { closeRamahPrs } = await import('../src/repo.ts');
  const calls: string[][] = [];
  const gh = (a: string[]) => {
    calls.push(a);
    if (a[1] === 'list') return JSON.stringify([
      { number: 1, headRefName: 'ramah/fixes-20261201' },
      { number: 2, headRefName: 'ramah/fixes-20261220' },
      { number: 3, headRefName: 'main-fix' },
    ]);
    return '';
  };
  assert.deepEqual(closeRamahPrs(gh, 'o/r', 'ramah/fixes-20261220', 'Superseded by #2'), [1]);
  const close = calls.find((a) => a[1] === 'close')!;
  assert.deepEqual(close.slice(0, 5), ['pr', 'close', '1', '--comment', 'Superseded by #2']);
});
