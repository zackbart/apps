import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bible-asc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = join(dir, 'key with spaces.p8');
  writeFileSync(key, 'test key placeholder');
  writeFileSync(join(dir, 'asc'), `#!${process.execPath}\nconsole.log(JSON.stringify({args:process.argv.slice(2),env:Object.fromEntries(Object.entries(process.env).filter(([k])=>k.startsWith('ASC_')))}));\n`, { mode: 0o700 });
  return args => spawnSync(process.execPath, [resolve('scripts/asc.mjs'), ...args], {
    encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`,
      READ_THE_BIBLE_ASC_KEY_PATH: key, ASC_PROFILE: 'loadout', ASC_KEY_ID: 'wrong',
      ASC_ISSUER_ID: 'wrong', ASC_PRIVATE_KEY_PATH: '/wrong/key', ASC_TOKEN: 'wrong',
      ASC_CONFIG_PATH: '/wrong/config', ASC_BYPASS_KEYCHAIN: '0' },
  });
}

test('ignores inherited credentials and profiles on ASC calls', t => {
  const result = fixture(t)(['builds', 'list']);
  assert.equal(result.status, 0, result.stderr);
  const { env } = JSON.parse(result.stdout);
  assert.equal(env.ASC_KEY_ID, '54XQ4Z6P6R');
  assert.equal(env.ASC_APP_ID, '6800169427');
  assert.equal(env.ASC_BYPASS_KEYCHAIN, '1');
  for (const name of ['ASC_PROFILE', 'ASC_TOKEN', 'ASC_CONFIG_PATH']) assert.equal(env[name], undefined);
});

test('passes the same credential to Xcode archive and export, preserving spaces', t => {
  const run = fixture(t);
  for (const command of ['archive', 'export']) {
    const result = run(['xcode', command]);
    assert.equal(result.status, 0, result.stderr);
    const { args, env } = JSON.parse(result.stdout);
    const at = args.indexOf('--xcodebuild-flag=-authenticationKeyPath');
    assert.equal(args[at + 1], `--xcodebuild-flag=${env.ASC_PRIVATE_KEY_PATH}`);
    assert(args.includes('--xcodebuild-flag=54XQ4Z6P6R'));
    assert(args.includes('--xcodebuild-flag=-allowProvisioningUpdates'));
  }
});

test('rejects profile and Xcode credential overrides instead of silently switching', t => {
  const run = fixture(t);
  for (const args of [['--profile=loadout', 'apps', 'list'], ['auth', 'switch'],
    ['xcode', 'export', '--xcodebuild-flag=-authenticationKeyPath']]) {
    assert.notEqual(run(args).status, 0);
  }
});
