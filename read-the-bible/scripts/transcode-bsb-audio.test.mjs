import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import {
  CANONICAL_AUDIO,
  EXPECTED_CHAPTERS,
  STALE_ATOMIC_TEMP_MS,
  assertSafeAcquisitionPaths,
  assertSafePaths,
  atomicWriteJson,
  canonicalIssues,
  compareKeys,
  corpusFilePath,
  expectedBsbFiles,
  inspectAudio,
  loadSourceManifest,
  run,
  sha256,
  sourceManifestDocument,
  unexpectedStageFiles,
  verifySourceManifest,
} from "./bsb-transcode-lib.mjs";
import { acquireBsbAudio, parseAcquireArguments } from "./acquire-bsb-audio.mjs";
import { parseArguments, runWorkflow } from "./transcode-bsb-audio.mjs";

test("the production plan contains exactly the canonical 1,189 BSB keys", () => {
  const files = expectedBsbFiles();
  assert.equal(files.length, EXPECTED_CHAPTERS);
  assert.equal(new Set(files.map(({ key }) => key)).size, EXPECTED_CHAPTERS);
  assert.ok(files.some(({ key }) => key === "bsb/GEN/001.mp3"));
  assert.ok(files.some(({ key }) => key === "bsb/PSA/119.mp3"));
  assert.ok(files.some(({ key }) => key === "bsb/REV/022.mp3"));
  assert.ok(files.every(({ key }) => /^bsb\/[0-9A-Z]{3}\/\d{3}\.mp3$/.test(key)));
  assert.deepEqual(["z", "ä", "a", "Z"].sort(compareKeys), ["Z", "a", "z", "ä"]);
});

test("argument parsing rejects ambiguous or excessive execution", () => {
  assert.throws(() => parseArguments(["--dry-run", "--verify-only"]));
  assert.throws(() => parseArguments(["--concurrency", "9"]));
  assert.throws(() => parseArguments(["--source", "value", "--unknown"]));
  assert.throws(() => parseAcquireArguments(["--concurrency", "0"]));
  assert.throws(() => parseAcquireArguments(["--source", "value", "--unknown"]));
});

test("path safeguards reject overlap and control files in either audio tree", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-safety-"));
  try {
    const source = resolve(root, "source");
    await mkdir(source);
    await assert.rejects(() => assertSafePaths(source, source, resolve(root, "manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(source, "stage"), resolve(root, "manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "stage"), resolve(root, "stage/manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "stage"), resolve(source, "manifest.json")));
    await assert.rejects(() => assertSafePaths(
      source, resolve(root, "stage"), resolve(root, "manifest.json"), resolve(source, "checkpoint.json"),
    ));
    await assert.rejects(() => assertSafePaths(
      source, resolve(root, "stage"), resolve(root, "manifest.json"), resolve(root, "stage/checkpoint.json"),
    ));
    await assert.rejects(() => assertSafePaths(
      source, resolve(root, "stage"), resolve(root, "control.json"), resolve(root, "control.json"),
    ));
    await assert.rejects(
      () => assertSafePaths(source, resolve(root, "stage"), resolve(root, "manifest.json"), null, resolve(source, "source.json")),
      /Source manifest must live outside/,
    );
    await assert.rejects(() => assertSafePaths("/", resolve(root, "stage"), resolve(root, "manifest.json")), /unsafe source/);
    await assert.rejects(() => assertSafePaths(source, "/", resolve(root, "manifest.json")), /unsafe stage/);
    await assert.rejects(
      () => assertSafePaths(process.env.HOME, resolve(root, "stage"), resolve(root, "manifest.json")),
      /unsafe source/,
    );
    await assert.rejects(
      () => assertSafePaths(source, process.env.HOME, resolve(root, "manifest.json")),
      /unsafe stage/,
    );
    await assert.rejects(() => assertSafeAcquisitionPaths("/", resolve(root, "source.json")), /unsafe source/);
    await assert.rejects(
      () => assertSafeAcquisitionPaths(process.env.HOME, resolve(root, "source.json")),
      /unsafe source/,
    );
    await assert.rejects(
      () => assertSafeAcquisitionPaths(source, resolve(source, "source.json")),
      /must live outside/,
    );
    const sibling = resolve(root, "source-sibling");
    const accepted = await assertSafePaths(source, sibling, resolve(root, "manifest.json"));
    assert.ok(accepted.stage.endsWith("/source-sibling"));
    assert.throws(() => corpusFilePath(source, { relativePath: "../escape.mp3" }), /invalid corpus relative path/);
    await symlink(root, resolve(root, "linked-parent"));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "linked-parent/stage"), resolve(root, "manifest.json")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("atomic JSON writes clear stale crash temps without colliding with live temp names", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-atomic-"));
  try {
    const target = resolve(root, "checkpoint.json");
    const stale = resolve(root, ".checkpoint.json.123.tmp");
    await writeFile(stale, "partial");
    const old = new Date(Date.now() - STALE_ATOMIC_TEMP_MS - 1_000);
    await utimes(stale, old, old);
    await atomicWriteJson(target, { safe: true });
    assert.deepEqual(JSON.parse(await readFile(target, "utf8")), { safe: true });
    await assert.rejects(() => stat(stale), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const fixtureChapters = [
  { key: "bsb/GEN/001.mp3", bookCode: "GEN", chapter: 1, relativePath: "GEN/001.mp3" },
  { key: "bsb/REV/022.mp3", bookCode: "REV", chapter: 22, relativePath: "REV/022.mp3" },
];

const generateSource = async (file, frequency = 440) => {
  await mkdir(dirname(file), { recursive: true });
  await run("ffmpeg", [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
    `sine=frequency=${frequency}:duration=0.6`, "-ac", "1", "-ar", "44100",
    "-codec:a", "libmp3lame", "-b:a", "192k", file,
  ]);
};

const writeFixtureSourceManifest = async (source, manifest, fixtures = fixtureChapters) => {
  const bindings = new Map();
  for (const fixture of fixtures) {
    const file = resolve(source, fixture.relativePath);
    const details = await stat(file);
    bindings.set(fixture.key, {
      relativePath: fixture.relativePath,
      bytes: details.size,
      sha256: await sha256(file),
    });
  }
  await atomicWriteJson(manifest, sourceManifestDocument(bindings, fixtures.length));
  return manifest;
};

test("acquisition uses direct argv, replaces unbound files, and reuses only trusted bindings", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-acquire-argv-"));
  const source = resolve(root, "source with spaces;not-shell");
  const sourceManifest = resolve(root, "source manifest.json");
  const fakeWrangler = resolve(root, "fake wrangler;safe");
  const argvLog = resolve(root, "argv.jsonl");
  const fixture = [fixtureChapters[0]];
  try {
    await mkdir(dirname(resolve(source, fixture[0].relativePath)), { recursive: true });
    await writeFile(resolve(source, fixture[0].relativePath), "untrusted existing bytes");
    await writeFile(fakeWrangler, `#!/usr/bin/env node
const { appendFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(argvLog)}, JSON.stringify(args) + "\\n");
writeFileSync(args[args.indexOf("--file") + 1], "trusted R2 bytes");
`);
    await chmod(fakeWrangler, 0o700);

    const options = {
      source, sourceManifest, wrangler: fakeWrangler, concurrency: 1, allowFixtureCorpus: true,
    };
    const first = await acquireBsbAudio(options, fixture);
    assert.equal(first.acquired, 1);
    assert.equal(first.reused, 0);
    assert.equal(await readFile(resolve(source, fixture[0].relativePath), "utf8"), "trusted R2 bytes");
    const calls = (await readFile(argvLog, "utf8")).trim().split("\n").map(JSON.parse);
    assert.deepEqual(calls, [[
      "r2", "object", "get", `readthebible-audio/${fixture[0].key}`,
      "--remote", "--file", `${resolve(first.source, fixture[0].relativePath)}.downloading`,
    ]]);

    const second = await acquireBsbAudio(options, fixture);
    assert.equal(second.acquired, 0);
    assert.equal(second.reused, 1);
    assert.equal((await readFile(argvLog, "utf8")).trim().split("\n").length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("acquisition resumes safely on either side of rename and checkpoint", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-acquire-crash-"));
  const fixture = [fixtureChapters[0]];
  const downloadObject = async ({ key, temporary }) => {
    await writeFile(temporary, `downloaded:${key}`);
  };
  try {
    const beforeCheckpointSource = resolve(root, "before-checkpoint-source");
    const beforeCheckpointManifest = resolve(root, "before-checkpoint.json");
    const options = {
      source: beforeCheckpointSource,
      sourceManifest: beforeCheckpointManifest,
      concurrency: 1,
      allowFixtureCorpus: true,
    };
    let renamed = false;
    await assert.rejects(
      () => acquireBsbAudio(options, fixture, {
        downloadObject,
        afterRename: async () => {
          if (!renamed) { renamed = true; throw new Error("simulated crash after rename"); }
        },
      }),
      /simulated crash after rename/,
    );
    assert.equal(await readFile(resolve(beforeCheckpointSource, fixture[0].relativePath), "utf8"), `downloaded:${fixture[0].key}`);
    await assert.rejects(() => stat(beforeCheckpointManifest), { code: "ENOENT" });
    let reacquired = 0;
    const resumed = await acquireBsbAudio(options, fixture, {
      downloadObject: async (input) => { reacquired += 1; await downloadObject(input); },
    });
    assert.equal(reacquired, 1);
    assert.equal(resumed.acquired, 1);

    const afterCheckpointSource = resolve(root, "after-checkpoint-source");
    const afterCheckpointManifest = resolve(root, "after-checkpoint.json");
    const afterOptions = {
      ...options,
      source: afterCheckpointSource,
      sourceManifest: afterCheckpointManifest,
    };
    await assert.rejects(
      () => acquireBsbAudio(afterOptions, fixture, {
        downloadObject,
        afterCheckpoint: async () => { throw new Error("simulated crash after checkpoint"); },
      }),
      /simulated crash after checkpoint/,
    );
    assert.equal((await loadSourceManifest(afterCheckpointManifest, fixture)).size, 1);
    const afterResume = await acquireBsbAudio(afterOptions, fixture, {
      downloadObject: async () => { throw new Error("bound file must not be downloaded"); },
    });
    assert.equal(afterResume.reused, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("acquisition hard-fails when a bound source changes", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-acquire-binding-"));
  const fixture = [fixtureChapters[0]];
  const source = resolve(root, "source");
  const sourceManifest = resolve(root, "source.json");
  const options = { source, sourceManifest, concurrency: 1, allowFixtureCorpus: true };
  try {
    await acquireBsbAudio(options, fixture, {
      downloadObject: async ({ temporary }) => writeFile(temporary, "original bytes"),
    });
    await writeFile(resolve(source, fixture[0].relativePath), "changed! bytes");
    await assert.rejects(
      () => acquireBsbAudio(options, fixture, {
        downloadObject: async () => { throw new Error("must not reacquire a bound file"); },
      }),
      /source does not match the trusted acquisition manifest/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("acquisition bounds concurrency, stops scheduling, and drains in-flight failures", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-acquire-drain-"));
  const fixtures = [
    fixtureChapters[0],
    fixtureChapters[1],
    { key: "bsb/GEN/002.mp3", bookCode: "GEN", chapter: 2, relativePath: "GEN/002.mp3" },
  ];
  let active = 0;
  let maximumActive = 0;
  const started = [];
  const finished = [];
  try {
    await assert.rejects(
      () => acquireBsbAudio({
        source: resolve(root, "source"),
        sourceManifest: resolve(root, "source.json"),
        concurrency: 2,
        allowFixtureCorpus: true,
      }, fixtures, {
        downloadObject: async ({ item, temporary }) => {
          active += 1;
          maximumActive = Math.max(maximumActive, active);
          started.push(item.key);
          try {
            await new Promise((resolveDelay) => setTimeout(resolveDelay, item === fixtures[0] ? 10 : 40));
            if (item === fixtures[0]) throw new Error("first download failed");
            await writeFile(temporary, item.key);
          } finally {
            active -= 1;
            finished.push(item.key);
          }
        },
      }),
      /first download failed/,
    );
    assert.equal(maximumActive, 2);
    assert.equal(active, 0);
    assert.deepEqual(new Set(started), new Set(fixtures.slice(0, 2).map(({ key }) => key)));
    assert.deepEqual(new Set(finished), new Set(started));
    assert.ok(!started.includes(fixtures[2].key));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("source manifests reject missing, wrong, and extra bindings", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-source-manifest-negative-"));
  const source = resolve(root, "source");
  const sourceManifest = resolve(root, "source.json");
  try {
    for (const [index, fixture] of fixtureChapters.entries()) {
      await generateSource(resolve(source, fixture.relativePath), 440 + index * 110);
    }
    await writeFixtureSourceManifest(source, sourceManifest);
    const valid = JSON.parse(await readFile(sourceManifest, "utf8"));

    await atomicWriteJson(sourceManifest, {
      ...valid,
      complete: false,
      entries: valid.entries.slice(0, 1),
    });
    await assert.rejects(
      () => verifySourceManifest(source, sourceManifest, fixtureChapters),
      /Source manifest is incomplete/,
    );

    await atomicWriteJson(sourceManifest, {
      ...valid,
      entries: valid.entries.map((entry, index) => index === 0 ? { ...entry, sha256: "0".repeat(64) } : entry),
    });
    await assert.rejects(
      () => verifySourceManifest(source, sourceManifest, fixtureChapters),
      /source does not match the trusted acquisition manifest/,
    );

    await atomicWriteJson(sourceManifest, {
      ...valid,
      complete: false,
      entries: [...valid.entries, {
        key: "bsb/GEN/002.mp3",
        relativePath: "GEN/002.mp3",
        sha256: "1".repeat(64),
        bytes: 1,
      }],
    });
    await assert.rejects(
      () => loadSourceManifest(sourceManifest, fixtureChapters),
      /wrong, extra, or duplicate binding/,
    );

    await rm(sourceManifest);
    const untouchedStage = resolve(root, "untouched-stage");
    await assert.rejects(
      () => runWorkflow({
        source,
        sourceManifest,
        stage: untouchedStage,
        concurrency: 1,
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        allowFixtureCorpus: true,
      }, fixtureChapters),
      /Source manifest is required/,
    );
    await assert.rejects(() => stat(untouchedStage), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an equal-duration source swap is rejected before the stage is touched", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-source-swap-"));
  const origin = resolve(root, "origin-fixtures");
  const source = resolve(root, "source");
  const sourceManifest = resolve(root, "source.json");
  const stage = resolve(root, "stage");
  try {
    for (const [index, fixture] of fixtureChapters.entries()) {
      await generateSource(resolve(origin, fixture.relativePath), 330 + index * 330);
    }
    await acquireBsbAudio({
      source,
      sourceManifest,
      concurrency: 2,
      allowFixtureCorpus: true,
    }, fixtureChapters, {
      downloadObject: async ({ item, temporary }) => {
        await writeFile(temporary, await readFile(resolve(origin, item.relativePath)));
      },
    });
    const first = resolve(source, fixtureChapters[0].relativePath);
    const second = resolve(source, fixtureChapters[1].relativePath);
    const swap = resolve(root, "swap.mp3");
    await rename(first, swap);
    await rename(second, first);
    await rename(swap, second);

    await assert.rejects(
      () => runWorkflow({
        source,
        sourceManifest,
        stage,
        manifest: resolve(root, "output.json"),
        concurrency: 1,
        ffmpeg: "ffmpeg",
        ffprobe: "ffprobe",
        allowFixtureCorpus: true,
      }, fixtureChapters),
      /source does not match the trusted acquisition manifest/,
    );
    await assert.rejects(() => stat(stage), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("tiny corpus transcodes, validates, resumes, dry-runs, and rejects extras", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-integration-"));
  const source = resolve(root, "source");
  const stage = resolve(root, "stage");
  const dryStage = resolve(root, "dry-stage");
  const manifest = resolve(root, "manifest.json");
  const sourceManifest = resolve(root, "source-manifest.json");
  const fixtures = fixtureChapters;
  try {
    for (const [index, fixture] of fixtures.entries()) {
      const file = resolve(source, fixture.relativePath);
      await generateSource(file, 440 + index * 110);
    }
    await writeFixtureSourceManifest(source, sourceManifest, fixtures);

    const options = {
      source, sourceManifest, stage, manifest, concurrency: 2,
      ffmpeg: "ffmpeg", ffprobe: "ffprobe", allowFixtureCorpus: true,
    };
    const first = await runWorkflow(options, fixtures);
    assert.equal(first.valid, true);
    assert.equal(first.summary.transcoded, 2);
    assert.equal(first.summary.reused, 0);
    assert.deepEqual(first.unexpectedFiles, []);
    assert.deepEqual(first.entries.map(({ key }) => key), fixtures.map(({ key }) => key));
    const persisted = JSON.parse(await readFile(manifest, "utf8"));
    assert.equal(persisted.valid, true);
    assert.equal(persisted.entries[0].output.id3Version, 4);
    assert.ok(["Xing", "Info"].includes(persisted.entries[0].output.xingHeader));
    assert.ok(Number.isFinite(persisted.entries[0].output.formatBitrate));

    for (const fixture of fixtures) {
      const inspected = await inspectAudio(resolve(stage, fixture.relativePath));
      assert.deepEqual(canonicalIssues(inspected), []);
      assert.equal(inspected.bitrate, CANONICAL_AUDIO.bitrate);
      assert.equal(inspected.sampleRate, CANONICAL_AUDIO.sampleRate);
    }
    const before = await Promise.all(fixtures.map(({ relativePath }) => stat(resolve(stage, relativePath))));
    const second = await runWorkflow(options, fixtures);
    const after = await Promise.all(fixtures.map(({ relativePath }) => stat(resolve(stage, relativePath))));
    assert.equal(second.summary.reused, 2);
    assert.equal(second.summary.transcoded, 0);
    assert.deepEqual(after.map(({ mtimeMs }) => mtimeMs), before.map(({ mtimeMs }) => mtimeMs));

    const dry = await runWorkflow({ ...options, stage: dryStage, manifest: resolve(root, "dry.json"), dryRun: true }, fixtures);
    assert.equal(dry.valid, false);
    assert.equal(dry.summary.wouldTranscode, 2);
    await assert.rejects(() => stat(dryStage));

    await writeFile(resolve(stage, "unexpected.txt"), "nope");
    assert.deepEqual(await unexpectedStageFiles(stage, fixtures), ["unexpected.txt"]);
    await assert.rejects(() => runWorkflow(options, fixtures), /Unexpected staged files/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("checkpoint provenance rejects swapped equal-duration chapters in resume and verify-only", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-provenance-"));
  const source = resolve(root, "source");
  const stage = resolve(root, "stage");
  const manifest = resolve(root, "manifest.json");
  const checkpoint = resolve(root, "checkpoint.json");
  const sourceManifest = resolve(root, "source-manifest.json");
  try {
    for (const [index, fixture] of fixtureChapters.entries()) {
      await generateSource(resolve(source, fixture.relativePath), 330 + index * 330);
    }
    await writeFixtureSourceManifest(source, sourceManifest);
    const options = {
      source, sourceManifest, stage, manifest, checkpoint, concurrency: 2,
      ffmpeg: "ffmpeg", ffprobe: "ffprobe", allowFixtureCorpus: true,
    };
    await runWorkflow(options, fixtureChapters);
    const first = resolve(stage, fixtureChapters[0].relativePath);
    const second = resolve(stage, fixtureChapters[1].relativePath);
    const swap = resolve(root, "swap.mp3");
    await rename(first, swap);
    await rename(second, first);
    await rename(swap, second);
    await assert.rejects(
      () => runWorkflow({ ...options, verifyOnly: true }, fixtureChapters),
      /provenance mismatch with checkpoint/,
    );
    await assert.rejects(
      () => runWorkflow(options, fixtureChapters),
      /provenance mismatch with checkpoint/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a durable partial checkpoint safely resumes after interruption", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-resume-"));
  const source = resolve(root, "source");
  const stage = resolve(root, "stage");
  const manifest = resolve(root, "manifest.json");
  const checkpoint = resolve(root, "checkpoint.json");
  const sourceManifest = resolve(root, "source-manifest.json");
  const options = {
    source, sourceManifest, stage, manifest, checkpoint, concurrency: 1,
    ffmpeg: "ffmpeg", ffprobe: "ffprobe", allowFixtureCorpus: true,
  };
  try {
    await generateSource(resolve(source, fixtureChapters[0].relativePath));
    const broken = resolve(source, fixtureChapters[1].relativePath);
    await mkdir(dirname(broken), { recursive: true });
    await writeFile(broken, "interrupted download");
    await writeFixtureSourceManifest(source, sourceManifest);
    await assert.rejects(() => runWorkflow(options, fixtureChapters), /ffprobe exited/);
    const partial = JSON.parse(await readFile(checkpoint, "utf8"));
    assert.equal(partial.complete, false);
    assert.deepEqual(partial.entries.map(({ key }) => key), [fixtureChapters[0].key]);
    const completedBefore = await stat(resolve(stage, fixtureChapters[0].relativePath));

    await generateSource(broken, 880);
    await writeFixtureSourceManifest(source, sourceManifest);
    const resumed = await runWorkflow(options, fixtureChapters);
    const completedAfter = await stat(resolve(stage, fixtureChapters[0].relativePath));
    assert.equal(resumed.summary.reused, 1);
    assert.equal(resumed.summary.transcoded, 1);
    assert.equal(completedAfter.mtimeMs, completedBefore.mtimeMs);
    const complete = JSON.parse(await readFile(checkpoint, "utf8"));
    assert.equal(complete.complete, true);
    assert.equal(complete.entries.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("canonical validation rejects missing seek headers, ID3v2.3, and excessive metadata overhead", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-negative-"));
  const makeCandidate = async (name, extraArguments) => {
    const file = resolve(root, name);
    await run("ffmpeg", [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
      "sine=frequency=440:duration=0.6", "-map_metadata", "-1", "-vn", "-map", "0:a:0",
      "-codec:a", "libmp3lame", "-b:a", "32k", "-ar", "48000", "-ac", "1",
      ...extraArguments, "-f", "mp3", file,
    ]);
    return inspectAudio(file);
  };
  try {
    const noSeekHeader = await makeCandidate("no-seek.mp3", ["-write_xing", "0", "-id3v2_version", "4"]);
    assert.ok(canonicalIssues(noSeekHeader).some((issue) => issue === "xingHeader=none"));

    const oldId3 = await makeCandidate("id3v23.mp3", ["-write_xing", "1", "-id3v2_version", "3"]);
    assert.ok(["Xing", "Info"].includes(oldId3.xingHeader));
    assert.ok(canonicalIssues(oldId3).some((issue) => issue === "id3Version=3"));

    const bloated = await makeCandidate("bloated.mp3", [
      "-write_xing", "1", "-id3v2_version", "4", "-metadata", `comment=${"x".repeat(12_000)}`,
    ]);
    assert.ok(["Xing", "Info"].includes(bloated.xingHeader));
    assert.ok(canonicalIssues(bloated).some((issue) => issue.startsWith("containerOverheadBytes=")));
    assert.ok(canonicalIssues(bloated).some((issue) => issue.startsWith("formatBitrate=")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
