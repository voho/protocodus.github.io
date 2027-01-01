// Unit checks for Batch 5 tooling/packaging scripts:
// scripts/catalog-live-check.mjs, scripts/podcare-{demo,tinyasr,transcript-model,languages}.mjs,
// and scripts/product-snapshot.sh.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// 1. Run catalog-live-check.mjs --self-test (includes fail-fast 3 MiB limit, malformed URL, numeric entities).
{
  const script = fileURLToPath(new URL('../scripts/catalog-live-check.mjs', import.meta.url));
  const out = execFileSync(process.execPath, [script, '--self-test'], { encoding: 'utf8' });
  assert.match(out, /fail-fast limit/);
}

// 2. Podcare packaging scripts validate CLI args & inputs before writing.
{
  const checks = [
    ['../scripts/podcare-tinyasr.mjs', [], /Usage:/],
    ['../scripts/podcare-tinyasr.mjs', ['/nonexistent-tinyasr-clone'], /Missing required input:/],
    ['../scripts/podcare-transcript-model.mjs', [], /Usage:/],
    ['../scripts/podcare-transcript-model.mjs', ['/nonexistent-export-dir'], /Missing required input:/],
    ['../scripts/podcare-languages.mjs', [], /Usage:/],
    ['../scripts/podcare-languages.mjs', ['/nonexistent-models-dir'], /Missing required input:/],
  ];
  for (const [rel, args, pattern] of checks) {
    const absScript = fileURLToPath(new URL(rel, import.meta.url));
    let failed = false;
    let stderr = '';
    try {
      execFileSync(process.execPath, [absScript, ...args], { stdio: 'pipe', encoding: 'utf8' });
    } catch (err) {
      failed = err.status !== 0;
      stderr = String(err.stderr || '');
    }
    assert.ok(failed, `${rel} ${args.join(' ')} must exit non-zero`);
    assert.match(stderr, pattern, `${rel} stderr must match ${pattern}`);
  }
}

// 3. podcare-demo.mjs forces mono 48 kHz decode; product-snapshot.sh creates destination dir and parses cleanly.
{
  const demo = await readFile(new URL('../scripts/podcare-demo.mjs', import.meta.url), 'utf8');
  assert.match(demo, /'-ac',\s*'1',\s*'-ar',\s*'48000'/);

  const snapPath = fileURLToPath(new URL('../scripts/product-snapshot.sh', import.meta.url));
  execFileSync('bash', ['-n', snapPath]);
  const snap = await readFile(snapPath, 'utf8');
  const mk = snap.indexOf('mkdir -p "$destination"');
  const tar = snap.indexOf('tar -xC "$destination"');
  assert.ok(mk >= 0 && tar > mk, 'mkdir -p "$destination" must exist and precede tar extract');
}

console.log('platform-packaging-check: ALL PASS');
