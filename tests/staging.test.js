const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

const {
  getStagingRoot,
  getStagingDirectory,
  createStagingDirectory
} = require("../src/staging.js");

test("Staging root is separate from final directory", () => {
  const destination = path.resolve("downloads");

  assert.equal(
    getStagingRoot(destination),
    path.resolve("downloads-staging")
  );
});

test("Same record produces same staging path", () => {
  assert.equal(
    getStagingDirectory("downloads", "record-100"),
    getStagingDirectory("downloads", "record-100")
  );
});

test("Different records produce different staging paths", () => {
  assert.notEqual(
    getStagingDirectory("downloads", "record-100"),
    getStagingDirectory("downloads", "record-101")
  );
});

test("Reject empty record ID", () => {
  assert.throws(() => {
    getStagingDirectory("downloads", "");
  });
});

test("Create staging without creating final directory", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "staging-test-")
  );

  try {
    const destination = path.join(root, "downloads");

    const staging = await createStagingDirectory(
      destination,
      "record-100"
    );

    const stats = await fs.stat(staging);

    assert.equal(stats.isDirectory(), true);

    await assert.rejects(
      fs.stat(destination),
      { code: "ENOENT" }
    );
  } finally {
    await fs.rm(root, {
      recursive: true,
      force: true
    });
  }
});

test("Reject empty download directory", () => {
  assert.throws(() => {
    getStagingRoot("");
  });
});

test("Reject filesystem root", () => {
  const root = path.parse(process.cwd()).root;

  assert.throws(() => {
    getStagingRoot(root);
  });
});

test("Unsafe record ID cannot escape staging root", () => {
  const directory = getStagingDirectory(
    "downloads",
    "../../example"
  );

  assert.equal(
    path.dirname(directory),
    getStagingRoot("downloads")
  );
});