const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

const {
  getTransactionPath,
  validateTransaction,
  saveTransaction,
  loadTransaction,
  transitionTransaction,
    removeCommittedTransaction,
  calculateFileHash,
  verifyTransactionFile,
  commitStoredFile,
} = require("../src/storageTransaction.js");

const {
  loadFileManifest,
} = require("../src/fileManifest.js");

const {
  promoteFile,
} = require("../src/filePromotion.js");

async function createEnvironment(t) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "transaction-test-")
  );

  t.after(async () => {
    await fs.rm(directory, {
      recursive: true,
      force: true,
    });
  });

  return directory;
}

function createTransaction() {
  return {
    version: 1,
    id: "sample-transaction-100",
    state: "prepared",
  };
}

test("Save and reload transaction", async (t) => {
  const directory = await createEnvironment(t);

  const transaction = createTransaction();

  await saveTransaction(directory, transaction);

  assert.deepEqual(
    await loadTransaction(directory, transaction.id),
    transaction
  );
});

test("Persist transaction state changes", async (t) => {
  const directory = await createEnvironment(t);

  const transaction = createTransaction();

  for (const state of [
    "prepared",
    "promoted",
    "committed",
  ]) {
    transaction.state = state;

    await saveTransaction(directory, transaction);

    const saved = await loadTransaction(
      directory,
      transaction.id
    );

    assert.equal(saved.state, state);
  }
});

test("Missing transaction returns null", async (t) => {
  const directory = await createEnvironment(t);

  assert.equal(
    await loadTransaction(directory, "missing"),
    null
  );
});

test("Reject invalid transaction state", () => {
  const transaction = createTransaction();

  transaction.state = "unknown";

  assert.throws(
    () => validateTransaction(transaction),
    /Invalid transaction/
  );
});

test("Reject invalid transaction ID", () => {
  for (const id of ["", null, undefined, 123]) {
    assert.throws(
      () => getTransactionPath("./transactions", id),
      /Invalid transaction ID/
    );
  }
});

test("Transaction ID cannot escape directory", () => {
  const directory = path.resolve("transactions");

  const transactionPath = getTransactionPath(
    directory,
    "../../outside"
  );

  assert.equal(
    path.dirname(transactionPath),
    directory
  );
});

test("Reject corrupted transaction JSON", async (t) => {
  const directory = await createEnvironment(t);

  const transaction = createTransaction();

  const transactionPath = getTransactionPath(
    directory,
    transaction.id
  );

  await fs.writeFile(
    transactionPath,
    "{invalid-json"
  );

  await assert.rejects(
    loadTransaction(directory, transaction.id),
    SyntaxError
  );
});

test("Reject mismatched transaction identity", async (t) => {
  const directory = await createEnvironment(t);

  const transaction = createTransaction();

  const transactionPath = getTransactionPath(
    directory,
    "different-id"
  );

  await fs.writeFile(
    transactionPath,
    JSON.stringify(transaction)
  );

  await assert.rejects(
    loadTransaction(directory, "different-id"),
    /Transaction ID mismatch/
  );
});

test("Allow valid transaction transitions", async (t) => {
  const directory = await createEnvironment(t);
  const transaction = createTransaction();

  await saveTransaction(directory, transaction);

  const promoted = await transitionTransaction(
    directory,
    transaction.id,
    "promoted"
  );

  assert.equal(promoted.state, "promoted");

  const committed = await transitionTransaction(
    directory,
    transaction.id,
    "committed"
  );

  assert.equal(committed.state, "committed");
});

test("Reject skipped transaction state", async (t) => {
  const directory = await createEnvironment(t);
  const transaction = createTransaction();

  await saveTransaction(directory, transaction);

  await assert.rejects(
    transitionTransaction(
      directory,
      transaction.id,
      "committed"
    ),
    /Invalid transaction transition/
  );

  const saved = await loadTransaction(
    directory,
    transaction.id
  );

  assert.equal(saved.state, "prepared");
});

test("Allow repeated transaction state", async (t) => {
  const directory = await createEnvironment(t);
  const transaction = createTransaction();

  await saveTransaction(directory, transaction);

  const result = await transitionTransaction(
    directory,
    transaction.id,
    "prepared"
  );

  assert.deepEqual(result, transaction);
});

test("Reject transition for missing transaction", async (t) => {
  const directory = await createEnvironment(t);

  await assert.rejects(
    transitionTransaction(
      directory,
      "missing",
      "promoted"
    ),
    /Transaction not found/
  );
});

test("Prevent removal of unfinished transaction", async (t) => {
  const directory = await createEnvironment(t);
  const transaction = createTransaction();

  await saveTransaction(directory, transaction);

  await assert.rejects(
    removeCommittedTransaction(
      directory,
      transaction.id
    ),
    /Cannot remove an unfinished transaction/
  );

  assert.deepEqual(
    await loadTransaction(directory, transaction.id),
    transaction
  );
});

test("Remove committed transaction", async (t) => {
  const directory = await createEnvironment(t);
  const transaction = createTransaction();

  await saveTransaction(directory, transaction);

  await transitionTransaction(
    directory,
    transaction.id,
    "promoted"
  );

  await transitionTransaction(
    directory,
    transaction.id,
    "committed"
  );

  assert.equal(
    await removeCommittedTransaction(
      directory,
      transaction.id
    ),
    true
  );

  assert.equal(
    await loadTransaction(directory, transaction.id),
    null
  );
});

test("Removing missing transaction returns false", async (t) => {
  const directory = await createEnvironment(t);

  assert.equal(
    await removeCommittedTransaction(
      directory,
      "missing"
    ),
    false
  );
});

async function createCommitEnvironment(t) {
  const root = await createEnvironment(t);

  const staging = path.join(root, "staging");

  await fs.mkdir(staging);

  const sourcePath = path.join(
    staging,
    "example.bin"
  );

  await fs.writeFile(
    sourcePath,
    Buffer.alloc(4096, 1)
  );

  return {
    transactionDirectory: path.join(
      root,
      "transactions"
    ),
    metadataDirectory: path.join(
      root,
      "manifests"
    ),
    recordId: "sample-record-100",
    sourcePath,
    destinationDirectory: path.join(
      root,
      "downloads"
    ),
    expectedSize: 4096,
  };
}

async function prepareTestTransaction(options) {
  const fileName = path.basename(
    options.sourcePath
  );

  const transaction = {
    version: 1,
    id: JSON.stringify([
      options.recordId,
      fileName.toLowerCase(),
    ]),
    state: "prepared",
    recordId: options.recordId,
    source: options.sourcePath,
    destination: path.join(
      options.destinationDirectory,
      fileName
    ),
    fileName,
    size: options.expectedSize,
    sha256: await calculateFileHash(
      options.sourcePath
    ),
    metadataDirectory:
      options.metadataDirectory,
  };

  await saveTransaction(
    options.transactionDirectory,
    transaction
  );

  return transaction;
}

test("Calculate file content hash", async (t) => {
  const options = await createCommitEnvironment(t);

  const hash = await calculateFileHash(
    options.sourcePath
  );

  assert.match(hash, /^[a-f0-9]{64}$/);
});

test("Reject file with incorrect content hash", async (t) => {
  const options = await createCommitEnvironment(t);

  await assert.rejects(
    verifyTransactionFile(
      options.sourcePath,
      4096,
      "0".repeat(64)
    ),
    /Transaction file hash mismatch/
  );
});

test("Commit complete storage transaction", async (t) => {
  const options = await createCommitEnvironment(t);

  const result = await commitStoredFile(options);

  const manifest = await loadFileManifest(
    options.metadataDirectory,
    options.recordId
  );

  assert.equal(manifest.files.length, 1);

  assert.equal(
    manifest.files[0].sha256,
    result.sha256
  );

  assert.equal(
    (await fs.stat(result.filePath)).size,
    4096
  );

  await assert.rejects(
    fs.stat(options.sourcePath),
    { code: "ENOENT" }
  );

  assert.deepEqual(
    await fs.readdir(options.transactionDirectory),
    []
  );
});

test("Recover prepared transaction", async (t) => {
  const options = await createCommitEnvironment(t);

  await prepareTestTransaction(options);

  const result = await commitStoredFile(options);

  assert.equal(result.size, 4096);
});

test("Recover after file promotion", async (t) => {
  const options = await createCommitEnvironment(t);

  await prepareTestTransaction(options);

  await promoteFile(
    options.sourcePath,
    options.destinationDirectory,
    options.expectedSize
  );

  const result = await commitStoredFile(options);

  assert.equal(result.size, 4096);

  const manifest = await loadFileManifest(
    options.metadataDirectory,
    options.recordId
  );

  assert.equal(manifest.files.length, 1);
});

test("Reject modified promoted file", async (t) => {
  const options = await createCommitEnvironment(t);

  const transaction =
    await prepareTestTransaction(options);

  await promoteFile(
    options.sourcePath,
    options.destinationDirectory,
    options.expectedSize
  );

  await fs.writeFile(
    transaction.destination,
    Buffer.alloc(4096, 2)
  );

  await assert.rejects(
    commitStoredFile(options),
    /Transaction file hash mismatch/
  );

  assert.notEqual(
    await loadTransaction(
      options.transactionDirectory,
      transaction.id
    ),
    null
  );
});