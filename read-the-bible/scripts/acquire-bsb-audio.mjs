#!/usr/bin/env node
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AUDIO_BUCKET,
  assertSafeAcquisitionPaths,
  assertSourceBinding,
  atomicWriteJson,
  corpusFilePath,
  expectedBsbFiles,
  loadSourceManifest,
  run,
  sha256,
  sourceManifestDocument,
  unexpectedSourceFiles,
  validateExpectedFiles,
} from "./bsb-transcode-lib.mjs";

const usage = `Usage:
  node --experimental-strip-types scripts/acquire-bsb-audio.mjs \\
    --source <original-bsb-directory> --source-manifest <manifest-file> [options]

Options:
  --concurrency <1-8>      Default: 2
  --wrangler <executable>  Default: wrangler
`;

export function parseAcquireArguments(arguments_) {
  const options = { concurrency: 2, wrangler: "wrangler" };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (["--source", "--source-manifest", "--concurrency", "--wrangler"].includes(argument)) {
      const value = arguments_[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Missing value for ${argument}`);
      const key = argument.slice(2).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
      options[key] = value;
      index += 1;
    } else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  options.concurrency = Number(options.concurrency);
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 8) {
    throw new Error("--concurrency must be an integer from 1 to 8");
  }
  return options;
}

export async function downloadR2Object({ wrangler, key, temporary }) {
  const arguments_ = [
    "r2", "object", "get", `${AUDIO_BUCKET}/${key}`,
    "--remote", "--file", temporary,
  ];
  // run() always uses spawn(shell:false); the key and destination remain
  // discrete argv values even when the destination contains shell syntax.
  await run(wrangler, arguments_, { stdout: "ignore" });
  return { command: wrangler, arguments: arguments_ };
}

async function durableRename(temporary, destination) {
  const handle = await open(temporary, "r");
  try { await handle.sync(); } finally { await handle.close(); }
  await rename(temporary, destination);
  const directory = await open(dirname(destination), "r");
  try { await directory.sync(); } catch (error) {
    if (!["EINVAL", "ENOTSUP"].includes(error.code)) throw error;
  } finally {
    await directory.close();
  }
}

export async function acquireBsbAudio(
  options,
  expected = expectedBsbFiles(),
  hooks = {},
) {
  validateExpectedFiles(expected, { allowFixtureCorpus: options.allowFixtureCorpus });
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 8) {
    throw new Error("concurrency must be an integer from 1 to 8");
  }
  if (!options.source || !options.sourceManifest) {
    throw new Error("--source and --source-manifest are required");
  }
  const paths = await assertSafeAcquisitionPaths(options.source, options.sourceManifest);
  await mkdir(paths.source, { recursive: true });
  const extras = await unexpectedSourceFiles(paths.source, expected, { allowScratch: true });
  if (extras.length) throw new Error(`Unexpected source files: ${extras.slice(0, 10).join(", ")}`);

  const bindings = await loadSourceManifest(paths.sourceManifest, expected, { allowPartial: true });
  let manifestWrites = Promise.resolve();
  const bindSource = async (item, binding) => {
    manifestWrites = manifestWrites.then(async () => {
      bindings.set(item.key, { relativePath: item.relativePath, ...binding });
      await atomicWriteJson(paths.sourceManifest, sourceManifestDocument(bindings, expected.length));
      await hooks.afterCheckpoint?.({ item, binding, paths });
    });
    await manifestWrites;
  };

  let cursor = 0;
  let completed = 0;
  let reused = 0;
  let acquired = 0;
  let workerFailure = null;
  const downloader = hooks.downloadObject ?? downloadR2Object;
  const worker = async () => {
    try {
      while (!workerFailure && cursor < expected.length) {
        const item = expected[cursor++];
        const destination = corpusFilePath(paths.source, item);
        const temporary = `${destination}.downloading`;
        const binding = bindings.get(item.key);
        await rm(temporary, { force: true });

        if (binding) {
          let details;
          try { details = await lstat(destination); } catch (error) {
            if (error.code === "ENOENT") throw new Error(`${item.key}: bound source file is missing`);
            throw error;
          }
          if (!details.isFile() || details.isSymbolicLink() || details.size === 0) {
            throw new Error(`${item.key}: bound source file is not a regular file`);
          }
          assertSourceBinding(item.key, { bytes: details.size, sha256: await sha256(destination) }, binding);
          reused += 1;
        } else {
          // An existing unbound destination may be the result of a crash after
          // rename. It is deliberately reacquired rather than trusted.
          await mkdir(dirname(destination), { recursive: true });
          const parent = await lstat(dirname(destination));
          if (!parent.isDirectory() || parent.isSymbolicLink()) {
            throw new Error(`${item.key}: destination parent is not a real directory`);
          }
          try {
            await downloader({ wrangler: options.wrangler, key: item.key, temporary, item, paths });
            const details = await lstat(temporary);
            if (!details.isFile() || details.isSymbolicLink() || details.size === 0) {
              throw new Error(`${item.key}: download did not produce a regular nonempty file`);
            }
            const binding_ = { bytes: details.size, sha256: await sha256(temporary) };
            await durableRename(temporary, destination);
            await hooks.afterRename?.({ item, binding: binding_, paths });
            await bindSource(item, binding_);
            acquired += 1;
          } catch (error) {
            await rm(temporary, { force: true });
            throw error;
          }
        }

        completed += 1;
        if (completed % 25 === 0 || completed === expected.length) {
          console.log(`Acquired or verified ${completed}/${expected.length} chapters`);
        }
      }
    } catch (error) {
      workerFailure ??= error;
      throw error;
    }
  };
  await Promise.allSettled(Array.from({ length: options.concurrency }, worker));
  if (workerFailure) throw workerFailure;

  const finalExtras = await unexpectedSourceFiles(paths.source, expected);
  if (finalExtras.length) throw new Error(`Unexpected source files: ${finalExtras.slice(0, 10).join(", ")}`);
  const finalBindings = await loadSourceManifest(paths.sourceManifest, expected);
  return {
    complete: finalBindings.size === expected.length,
    expectedObjects: expected.length,
    acquired,
    reused,
    source: paths.source,
    sourceManifest: paths.sourceManifest,
  };
}

async function main() {
  let options;
  try { options = parseAcquireArguments(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  if (options.help) { console.log(usage); return; }
  try {
    const result = await acquireBsbAudio(options);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) await main();
