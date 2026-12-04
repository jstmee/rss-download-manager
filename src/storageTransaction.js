const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const writeFileAtomic = require("write-file-atomic");

const { createReadStream } = require("node:fs");

const { promoteFile } = require("./filePromotion.js");

const { loadFileManifest, saveFileManifest } = require("./fileManifest.js");

const VALID_STATES = new Set(["prepared", "promoted", "committed"]);

function getTransactionPath(directory, transactionId) {
  if (typeof transactionId !== "string" || !transactionId.trim()) {
    throw new Error("Invalid transaction ID.");
  }

  const hash = crypto.createHash("sha256").update(transactionId).digest("hex");

  return path.join(directory, `${hash}.json`);
}

function validateTransaction(transaction) {
  if (
    !transaction ||
    transaction.version !== 1 ||
    typeof transaction.id !== "string" ||
    !transaction.id.trim() ||
    !VALID_STATES.has(transaction.state)
  ) {
    throw new Error("Invalid transaction.");
  }

  return transaction;
}

async function saveTransaction(directory, transaction) {
  validateTransaction(transaction);

  await fs.mkdir(directory, {
    recursive: true,
  });

  const transactionPath = getTransactionPath(directory, transaction.id);

  await writeFileAtomic(transactionPath, JSON.stringify(transaction, null, 2), {
    fsync: true,
  });
}

async function loadTransaction(directory, transactionId) {
  const transactionPath = getTransactionPath(directory, transactionId);

  try {
    const content = await fs.readFile(transactionPath, "utf8");

    const transaction = validateTransaction(JSON.parse(content));

    if (transaction.id !== transactionId) {
      throw new Error("Transaction ID mismatch.");
    }

    return transaction;
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  }
}

async function transitionTransaction(directory, transactionId, nextState) {
  const transaction = await loadTransaction(directory, transactionId);

  if (!transaction) {
    throw new Error("Transaction not found.");
  }

  const transitions = {
    prepared: "promoted",
    promoted: "committed",
    committed: null,
  };

  if (transaction.state === nextState) {
    return transaction;
  }

  if (transitions[transaction.state] !== nextState || nextState === null) {
    throw new Error("Invalid transaction transition.");
  }

  const updated = {
    ...transaction,
    state: nextState,
    updatedAt: new Date().toISOString(),
  };

  await saveTransaction(directory, updated);

  return updated;
}

async function removeCommittedTransaction(directory, transactionId) {
  const transaction = await loadTransaction(directory, transactionId);

  if (!transaction) {
    return false;
  }

  if (transaction.state !== "committed") {
    throw new Error("Cannot remove an unfinished transaction.");
  }

  await fs.unlink(getTransactionPath(directory, transactionId));

  return true;
}

async function calculateFileHash(filePath) {
  const hash = crypto.createHash("sha256");

  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }

  return hash.digest("hex");
}

async function verifyTransactionFile(filePath, expectedSize, expectedHash) {
  let stats;

  try {
    stats = await fs.lstat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }

    throw error;
  }

  if (!stats.isFile()) {
    throw new Error("Expected a regular file.");
  }

  if (stats.size !== expectedSize) {
    throw new Error("Transaction file size mismatch.");
  }

  const actualHash = await calculateFileHash(filePath);

  if (actualHash !== expectedHash) {
    throw new Error("Transaction file hash mismatch.");
  }

  return true;
}

async function commitStoredFile({
  transactionDirectory,
  metadataDirectory,
  recordId,
  sourcePath,
  destinationDirectory,
  expectedSize,
  sourceUrl = null,
  etag = null,
}) {
  if (typeof recordId !== "string" || !recordId.trim()) {
    throw new Error("Invalid record ID.");
  }

  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) {
    throw new Error("Invalid expected file size.");
  }

  const source = path.resolve(sourcePath);
  const directory = path.resolve(destinationDirectory);
  const fileName = path.basename(source);

  const destination = path.join(directory, fileName);

  if (source === destination) {
    throw new Error("Source and destination must be different.");
  }

  const transactionId = JSON.stringify([recordId, fileName.toLowerCase()]);

  let transaction = await loadTransaction(transactionDirectory, transactionId);

  if (!transaction) {
    const stats = await fs.lstat(source);

    if (!stats.isFile() || stats.size !== expectedSize) {
      throw new Error("Invalid source file.");
    }

    const sha256 = await calculateFileHash(source);

    transaction = {
      version: 1,
      id: transactionId,
      state: "prepared",
      recordId,
      source,
      destination,
      fileName,
      size: expectedSize,
      sha256,
      sourceUrl,
      etag,
      metadataDirectory: path.resolve(metadataDirectory),
      createdAt: new Date().toISOString(),
    };

    await saveTransaction(transactionDirectory, transaction);
  }

  if (
    transaction.recordId !== recordId ||
    transaction.source !== source ||
    transaction.destination !== destination ||
    transaction.fileName !== fileName ||
    transaction.size !== expectedSize ||
    (transaction.sourceUrl ?? null) !== sourceUrl ||
    (transaction.etag ?? null) !== etag ||
    transaction.metadataDirectory !== path.resolve(metadataDirectory) ||
    typeof transaction.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(transaction.sha256)
  ) {
    throw new Error("Transaction identity mismatch.");
  }

  if (transaction.state === "prepared") {
    const sourceExists = await verifyTransactionFile(
      source,
      transaction.size,
      transaction.sha256,
    );

    if (sourceExists) {
      await promoteFile(source, directory, transaction.size);
    }

    const destinationExists = await verifyTransactionFile(
      destination,
      transaction.size,
      transaction.sha256,
    );

    if (!destinationExists) {
      throw new Error("Transaction file is missing.");
    }

    transaction = await transitionTransaction(
      transactionDirectory,
      transactionId,
      "promoted",
    );
  }

  const destinationExists = await verifyTransactionFile(
    destination,
    transaction.size,
    transaction.sha256,
  );

  if (!destinationExists) {
    throw new Error("Promoted file is missing.");
  }

  const manifest = await loadFileManifest(metadataDirectory, recordId);

  const existing = manifest.files.find(
    (file) => file.fileName.toLowerCase() === fileName.toLowerCase(),
  );

  if (existing) {
    if (
      existing.size !== transaction.size ||
      existing.sha256 !== transaction.sha256 ||
      (existing.sourceUrl ?? null) !== sourceUrl ||
      (existing.etag ?? null) !== etag
    ) {
      throw new Error("Manifest file conflict.");
    }
  } else {
    if (transaction.state === "committed") {
      throw new Error("Committed manifest entry is missing.");
    }

    manifest.files.push({
      fileName,
      size: transaction.size,
      sha256: transaction.sha256,
      ...(sourceUrl !== null ? { sourceUrl } : {}),
      ...(etag !== null ? { etag } : {}),
      status: "completed",
      completedAt: new Date().toISOString(),
    });

    await saveFileManifest(metadataDirectory, recordId, manifest);
  }

  if (transaction.state === "promoted") {
    await transitionTransaction(
      transactionDirectory,
      transactionId,
      "committed",
    );
  }

  await removeCommittedTransaction(transactionDirectory, transactionId);

  return {
    fileName,
    filePath: destination,
    size: transaction.size,
    sha256: transaction.sha256,
  };
}

async function recoverStoredTransactions({
  transactionDirectory,
  metadataDirectory,
  recordId,
  stagingDirectory,
  destinationDirectory,
}) {
  let entries;

  try {
    entries = await fs.readdir(
      transactionDirectory,
      { withFileTypes: true }
    );
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }

    throw error;
  }

  const recovered = [];

  for (const entry of entries) {
    if (
      !entry.isFile() ||
      !/^[a-f0-9]{64}\.json$/.test(entry.name)
    ) {
      continue;
    }

    const transactionPath = path.join(
      transactionDirectory,
      entry.name
    );

    const transaction = validateTransaction(
      JSON.parse(
        await fs.readFile(transactionPath, "utf8")
      )
    );

    if (transaction.recordId !== recordId) {
      continue;
    }

    if (
      getTransactionPath(
        transactionDirectory,
        transaction.id
      ) !== transactionPath
    ) {
      throw new Error("Invalid transaction identity.");
    }

    const fileName = transaction.fileName;

    if (
      typeof fileName !== "string" ||
      !fileName ||
      fileName === "." ||
      fileName === ".." ||
      /[<>:"/\\|?*\x00-\x1F]/.test(fileName)
    ) {
      throw new Error("Invalid transaction filename.");
    }

    const result = await commitStoredFile({
      transactionDirectory,
      metadataDirectory,
      recordId,
      sourcePath: path.resolve(
        stagingDirectory,
        fileName
      ),
      destinationDirectory,
      expectedSize: transaction.size,
      sourceUrl: transaction.sourceUrl ?? null,
      etag: transaction.etag ?? null,
    });

    recovered.push(result);
  }

  return recovered;
}

module.exports = {
  getTransactionPath,
  validateTransaction,
  saveTransaction,
  loadTransaction,
  transitionTransaction,
  removeCommittedTransaction,
  calculateFileHash,
  verifyTransactionFile,
  commitStoredFile,
  recoverStoredTransactions,
};
