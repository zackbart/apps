import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import {
  CANONICAL_AUDIO,
  EXPECTED_CHAPTERS,
  assertSafePaths,
  canonicalIssues,
  expectedBsbFiles,
  inspectAudio,
  run,
  unexpectedStageFiles,
} from "./bsb-transcode-lib.mjs";
import { parseArguments, runWorkflow } from "./transcode-bsb-audio.mjs";

test("the production plan contains exactly the canonical 1,189 BSB keys", () => {
  const files = expectedBsbFiles();
  assert.equal(files.length, EXPECTED_CHAPTERS);
  assert.equal(new Set(files.map(({ key }) => key)).size, EXPECTED_CHAPTERS);
  assert.ok(files.some(({ key }) => key === "bsb/GEN/001.mp3"));
  assert.ok(files.some(({ key }) => key === "bsb/PSA/119.mp3"));
  assert.ok(files.some(({ key }) => key === "bsb/REV/022.mp3"));
  assert.ok(files.every(({ key }) => /^bsb\/[0-9A-Z]{3}\/\d{3}\.mp3$/.test(key)));
});

test("argument parsing rejects ambiguous or excessive execution", () => {
  assert.throws(() => parseArguments(["--dry-run", "--verify-only"]));
  assert.throws(() => parseArguments(["--concurrency", "9"]));
  assert.throws(() => parseArguments(["--source", "value", "--unknown"]));
});

test("path safeguards reject overlap, broad targets, and manifests inside stage", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "bsb-transcode-safety-"));
  try {
    const source = resolve(root, "source");
    await mkdir(source);
    await assert.rejects(() => assertSafePaths(source, source, resolve(root, "manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(source, "stage"), resolve(root, "manifest.json")));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "stage"), resolve(root, "stage/manifest.json")));
    await symlink(root, resolve(root, "linked-parent"));
    await assert.rejects(() => assertSafePaths(source, resolve(root, "linked-parent/stage"), resolve(root, "manifest.json")));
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
  const fixtures = [
    { key: "bsb/GEN/001.mp3", bookCode: "GEN", chapter: 1, relativePath: "GEN/001.mp3" },
    { key: "bsb/REV/022.mp3", bookCode: "REV", chapter: 22, relativePath: "REV/022.mp3" },
  ];
  try {
    for (const [index, fixture] of fixtures.entries()) {
      const file = resolve(source, fixture.relativePath);
      await mkdir(dirname(file), { recursive: true });
      await run("ffmpeg", [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
        `sine=frequency=${440 + index * 110}:duration=0.6`, "-ac", "1", "-ar", "44100",
        "-codec:a", "libmp3lame", "-b:a", "192k", file,
      ]);
    }

    const options = { source, stage, manifest, concurrency: 2, ffmpeg: "ffmpeg", ffprobe: "ffprobe", allowFixtureCorpus: true };
    const first = await runWorkflow(options, fixtures);
    assert.equal(first.valid, true);
    assert.equal(first.summary.transcoded, 2);
    assert.equal(first.summary.reused, 0);
    assert.deepEqual(first.unexpectedFiles, []);
    assert.deepEqual(first.entries.map(({ key }) => key), fixtures.map(({ key }) => key));
    const persisted = JSON.parse(await readFile(manifest, "utf8"));
    assert.equal(persisted.valid, true);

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
