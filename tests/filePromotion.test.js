const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

const {
  promoteFile,
} = require("../src/filePromotion.js");

async function createEnvironment(t) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "promotion-test-")
  );

  t.after(async () => {
    await fs.rm(root, {
      recursive: true,
      force: true,
    });
  });

  const staging = path.join(root, "staging");
  const destination = path.join(root, "final");

  await fs.mkdir(staging);

  const source = path.join(
    staging,
    "example.bin"
  );

  await fs.writeFile(
    source,
    Buffer.alloc(1024, 1)
  );

  return {
    source,
    destination,
  };
}

test("Promote a valid file", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  const result = await promoteFile(
    source,
    destination,
    1024
  );

  assert.equal(result.size, 1024);

  assert.equal(
    result.fileName,
    "example.bin"
  );

  assert.deepEqual(
    await fs.readFile(result.filePath),
    Buffer.alloc(1024, 1)
  );

  await assert.rejects(
    fs.stat(source),
    { code: "ENOENT" }
  );
});

test("Reject incorrect file size", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  await assert.rejects(
    promoteFile(source, destination, 2048),
    /size mismatch/
  );

  assert.equal(
    (await fs.stat(source)).size,
    1024
  );

  await assert.rejects(
    fs.stat(destination),
    { code: "ENOENT" }
  );
});

test("Never overwrite an existing file", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  await fs.mkdir(destination);

  const existing = path.join(
    destination,
    "example.bin"
  );

  await fs.writeFile(
    existing,
    "existing data"
  );

  await assert.rejects(
    promoteFile(source, destination, 1024),
    { code: "EEXIST" }
  );

  assert.equal(
    await fs.readFile(existing, "utf8"),
    "existing data"
  );

  assert.equal(
    (await fs.stat(source)).size,
    1024
  );
});

test("Reject invalid expected size", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  for (const size of [0, -1, 1.5, NaN]) {
    await assert.rejects(
      promoteFile(source, destination, size),
      /Invalid expected file size/
    );
  }
});

test("Reject missing source file", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  await fs.unlink(source);

  await assert.rejects(
    promoteFile(source, destination, 1024),
    { code: "ENOENT" }
  );
});

test("Reject directory as source", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  await assert.rejects(
    promoteFile(
      path.dirname(source),
      destination,
      1024
    ),
    /Source must be a regular file/
  );
});

test("Recover interrupted promotion", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  await fs.mkdir(destination);

  const finalPath = path.join(
    destination,
    "example.bin"
  );

  // Simulate a crash after hard link creation.
  await fs.link(source, finalPath);

  const result = await promoteFile(
    source,
    destination,
    1024
  );

  assert.equal(result.recovered, true);

  assert.deepEqual(
    await fs.readFile(finalPath),
    Buffer.alloc(1024, 1)
  );

  await assert.rejects(
    fs.stat(source),
    { code: "ENOENT" }
  );
});

test("Reject different file with identical size", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  await fs.mkdir(destination);

  const finalPath = path.join(
    destination,
    "example.bin"
  );

  await fs.writeFile(
    finalPath,
    Buffer.alloc(1024, 2)
  );

  await assert.rejects(
    promoteFile(source, destination, 1024),
    { code: "EEXIST" }
  );

  assert.deepEqual(
    await fs.readFile(source),
    Buffer.alloc(1024, 1)
  );

  assert.deepEqual(
    await fs.readFile(finalPath),
    Buffer.alloc(1024, 2)
  );
});

test("Normal promotion is not recovery", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  const result = await promoteFile(
    source,
    destination,
    1024
  );

  assert.equal(result.recovered, false);
});

test("Reject identical source and destination", async (t) => {
  const { source } =
    await createEnvironment(t);

  await assert.rejects(
    promoteFile(
      source,
      path.dirname(source),
      1024
    ),
    /Source and destination must be different/
  );
});

test("Reject invalid paths", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  for (const invalid of ["", " ", null, 123]) {
    await assert.rejects(
      promoteFile(invalid, destination, 1024),
      /Invalid file path/
    );

    await assert.rejects(
      promoteFile(source, invalid, 1024),
      /Invalid file path/
    );
  }
});

test("Reject destination that is a file", async (t) => {
  const { source, destination } =
    await createEnvironment(t);

  await fs.writeFile(
    destination,
    "existing data"
  );

  await assert.rejects(
    promoteFile(source, destination, 1024),
    /Destination must be a regular directory/
  );

  assert.equal(
    (await fs.stat(source)).size,
    1024
  );
});