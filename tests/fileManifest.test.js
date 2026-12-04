const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const {
  getManifestPath,
  loadFileManifest,
  saveFileManifest
} = require("../src/fileManifest.js");

test("Save and load separate file metadata", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "manifest-test-")
  );

  try {
    const manifest = {
      version: 1,
      files: [
        {
          fileName: "example.zip",
          size: 1024
        }
      ]
    };

    await saveFileManifest(
      directory,
      "example-1001",
      manifest
    );

    const loaded = await loadFileManifest(
      directory,
      "example-1001"
    );

    assert.deepEqual(loaded, manifest);

    const manifestPath = getManifestPath(
      directory,
      "example-1001"
    );

    assert.equal(
      path.dirname(manifestPath),
      directory
    );
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true
    });
  }
});

const { validateManifest } = require(
  "../src/fileManifest.js"
);

test("Accept empty manifest", () => {
  assert.doesNotThrow(() => {
    validateManifest({
      version: 1,
      files: []
    });
  });
});

test("Reject unsupported manifest version", () => {
  assert.throws(() => {
    validateManifest({
      version: 2,
      files: []
    });
  });
});

test("Reject invalid filename", () => {
  assert.throws(() => {
    validateManifest({
      version: 1,
      files: [
        {
          fileName: "../example.zip",
          size: 1024
        }
      ]
    });
  });
});

test("Reject negative file size", () => {
  assert.throws(() => {
    validateManifest({
      version: 1,
      files: [
        {
          fileName: "example.zip",
          size: -100
        }
      ]
    });
  });
});

test("Reject duplicate filenames", () => {
  assert.throws(() => {
    validateManifest({
      version: 1,
      files: [
        {
          fileName: "example.zip",
          size: 1024
        },
        {
          fileName: "EXAMPLE.zip",
          size: 2048
        }
      ]
    });
  });
});

test("Reject invalid manifest record ID", () => {
  for (const id of [null, undefined, "", 123]) {
    assert.throws(() => {
      getManifestPath("metadata", id);
    });
  }
});

test("Missing manifest returns empty metadata", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "manifest-test-")
  );

  try {
    const result = await loadFileManifest(
      directory,
      "missing-record"
    );

    assert.deepEqual(result, {
      version: 1,
      files: []
    });
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true
    });
  }
});

test("Reject corrupted manifest JSON", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "manifest-test-")
  );

  try {
    const manifestPath = getManifestPath(
      directory,
      "record-100"
    );

    await fs.writeFile(
      manifestPath,
      "{invalid json",
      "utf8"
    );

    await assert.rejects(
      loadFileManifest(directory, "record-100"),
      SyntaxError
    );
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true
    });
  }
});

test("Preserve additional legacy metadata fields", () => {
  const manifest = {
    version: 1,
    files: [
      {
        fileName: "example.zip",
        size: 1024,
        status: "completed",
        completedAt: "2026-01-01T00:00:00Z"
      }
    ]
  };

  assert.deepEqual(
    validateManifest(manifest),
    manifest
  );
});