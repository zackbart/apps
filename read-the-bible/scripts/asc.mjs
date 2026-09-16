import { accessSync, constants, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(resolve(root, 'ios/asc.json'), 'utf8'));
const args = process.argv.slice(2);
const keyPath = resolve(process.env.READ_THE_BIBLE_ASC_KEY_PATH
  || resolve(homedir(), 'Desktop/desk', config.keyFile));

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!args.length) fail('Usage: npm run ios:asc -- <asc command>. Check setup: npm run ios:release:check');
if (args[0] === 'auth' || args.some(arg => arg === '--profile' || arg.startsWith('--profile='))) {
  fail('This wrapper pins the Cursor Kittens credential. Update ios/asc.json for an intentional key rotation.');
}
try { accessSync(keyPath, constants.R_OK); } catch {
  fail(`Cursor Kittens signing key missing: ${keyPath}\nRestore ${config.keyFile}, or set READ_THE_BIBLE_ASC_KEY_PATH to its location. Do not substitute the Loadout key.`);
}

// Ignore inherited ASC_PROFILE, tokens, config paths, and unrelated account keys.
// A complete environment plus keychain bypass prevents global profile lookup.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ASC_')));
Object.assign(env, {
  ASC_BYPASS_KEYCHAIN: '1',
  ASC_STRICT_AUTH: 'true',
  ASC_KEY_ID: config.keyId,
  ASC_ISSUER_ID: config.issuerId,
  ASC_PRIVATE_KEY_PATH: keyPath,
  ASC_APP_ID: config.appId,
});

function run(commandArgs, capture = false) {
  const result = spawnSync('asc', commandArgs, {
    cwd: root, env, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error) fail(`Cannot run asc: ${result.error.message}. Install with Homebrew before releasing.`);
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}

if (args[0] === '--check') {
  const app = JSON.parse(run(['apps', 'view', '--id', config.appId, '--output', 'json'], true));
  if (app.data?.attributes?.bundleId !== config.bundleId) fail('ASC returned an unexpected app. Stop and check ios/asc.json.');
  console.log(`Cursor Kittens key ${config.keyId}: authenticated for ${config.bundleId} (${config.appId}).`);
  console.log('Archive/export will receive the same key explicitly. Signing is verified by a successful export.');
} else {
  if (args[0] === 'xcode' && ['archive', 'export'].includes(args[1])) {
    if (args.some(arg => /authenticationKey|allowProvisioningUpdates/.test(arg))) {
      fail('Do not supply Xcode authentication flags; this wrapper supplies the pinned Cursor Kittens key.');
    }
    for (const flag of ['-allowProvisioningUpdates', '-authenticationKeyPath', keyPath,
      '-authenticationKeyID', config.keyId, '-authenticationKeyIssuerID', config.issuerId]) {
      args.push(`--xcodebuild-flag=${flag}`);
    }
  }
  run(args);
}
