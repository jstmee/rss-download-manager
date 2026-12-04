const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

const {
  createStagingDirectory,
} = require("../src/staging.js");

const {
  promoteFile,
} = require("../src/filePromotion.js");

const {
  saveFileManifest,
  loadFileManifest,
} = require("../src/fileManifest.js");

const {
  recoverCompletedStagingFiles,
} = require("../src/downloader/multipartDownloader.js");

const {
  saveMetadata,
} = require("../src/downloader/downloadMetadata.js");

test("Complete storage workflow", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "storage-workflow-")
  );

  t.after(async () => {
    await fs.rm(root, {
      recursive: true,
      force: true,
    });
  });

  const recordId = "sample-record-100";

  const downloadRoot = path.join(
    root,
    "downloads"
  );

  const metadataDirectory = path.join(
    root,
    "data",
    "manifests"
  );

  const finalDirectory = path.join(
    downloadRoot,
    "sample-folder"
  );

  // Create staging directory.
  const stagingDirectory =
    await createStagingDirectory(
      downloadRoot,
      recordId
    );

  // Verify final directory does not exist yet.
  await assert.rejects(
    fs.stat(finalDirectory),
    { code: "ENOENT" }
  );

  // Create synthetic file.
  const source = path.join(
    stagingDirectory,
    "example.bin"
  );

  const content = Buffer.alloc(4096, 1);

  await fs.writeFile(source, content);

  // Promote completed file.
  const result = await promoteFile(
    source,
    finalDirectory,
    content.length
  );

  // Save external manifest.
  const manifest = {
    version: 1,
    files: [
      {
        fileName: result.fileName,
        size: result.size,
      },
    ],
  };

  await saveFileManifest(
    metadataDirectory,
    recordId,
    manifest
  );

  // Reload saved manifest.
  const savedManifest = await loadFileManifest(
    metadataDirectory,
    recordId
  );

  assert.deepEqual(
    savedManifest,
    manifest
  );

  // Verify final file contents.
  assert.deepEqual(
    await fs.readFile(result.filePath),
    content
  );

  // Verify staging file was removed.
  await assert.rejects(
    fs.stat(source),
    { code: "ENOENT" }
  );

  // Verify final folder contains only the file.
  assert.deepEqual(
    await fs.readdir(finalDirectory),
    ["example.bin"]
  );

  // Verify metadata is stored separately.
  const metadataFiles = await fs.readdir(
    metadataDirectory
  );

  assert.equal(metadataFiles.length, 1);
});

async function createRecoveryEnvironment(t) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "storage-recovery-")
  );

  t.after(async () => {
    await fs.rm(root, {
      recursive: true,
      force: true,
    });
  });

  const stagingDirectory = path.join(
    root,
    "staging"
  );

  await fs.mkdir(stagingDirectory);

  return {
    stagingDirectory,
    destinationDirectory: path.join(
      root,
      "downloads"
    ),
    metadataDirectory: path.join(
      root,
      "manifests"
    ),
    transactionDirectory: path.join(
      root,
      "transactions"
    ),
    recordId: "sample-record",
    sourceUrls: [
      "https://example.com/sample"
    ],
  };
}

async function createRecoveryFile(options) {
  const source = path.join(
    options.stagingDirectory,
    "example.bin"
  );

  await fs.writeFile(
    source,
    Buffer.alloc(4096, 1)
  );

  await saveMetadata(source, {
    sourceUrl: options.sourceUrls[0],
    fileName: "example.bin",
    totalBytes: 4096,
    etag: '"sample-etag"',
  });

  return source;
}

test("Recover completed staging file", async (t) => {
  const options =
    await createRecoveryEnvironment(t);

  await createRecoveryFile(options);

  const count =
    await recoverCompletedStagingFiles(options);

  assert.equal(count, 1);

  assert.deepEqual(
    await fs.readdir(options.stagingDirectory),
    []
  );

  assert.deepEqual(
    await fs.readdir(options.destinationDirectory),
    ["example.bin"]
  );

  const manifest = await loadFileManifest(
    options.metadataDirectory,
    options.recordId
  );

  assert.equal(manifest.files.length, 1);

  assert.equal(
    manifest.files[0].sourceUrl,
    options.sourceUrls[0]
  );

  assert.equal(
    manifest.files[0].size,
    4096
  );
});

test("Recover interrupted HTTP hardlink finalization", async (t) => {
  const options =
    await createRecoveryEnvironment(t);

  const source = await createRecoveryFile(
    options
  );

  await fs.link(source, `${source}.part`);

  const count =
    await recoverCompletedStagingFiles(options);

  assert.equal(count, 1);

  assert.deepEqual(
    await fs.readdir(options.stagingDirectory),
    []
  );
});

test("Reject conflicting staging file size", async (t) => {
  const options =
    await createRecoveryEnvironment(t);

  const source = await createRecoveryFile(
    options
  );

  await fs.truncate(source, 100);

  await assert.rejects(
    recoverCompletedStagingFiles(options),
    /Invalid completed staging file/
  );

  assert.equal(
    (await fs.stat(source)).size,
    100
  );
});

test("Repeated recovery does not duplicate manifest entries", async (t) => {
  const options =
    await createRecoveryEnvironment(t);

  await createRecoveryFile(options);

  assert.equal(
    await recoverCompletedStagingFiles(options),
    1
  );

  assert.equal(
    await recoverCompletedStagingFiles(options),
    0
  );

  const manifest = await loadFileManifest(
    options.metadataDirectory,
    options.recordId
  );

  assert.equal(manifest.files.length, 1);
});