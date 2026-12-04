const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

function getStagingRoot(downloadDirectory) {
  if (
    typeof downloadDirectory !== "string" ||
    !downloadDirectory.trim()
  ) {
    throw new Error("Invalid download directory.");
  }

  const directory = path.resolve(downloadDirectory);
  const parent = path.dirname(directory);

  if (directory === parent) {
    throw new Error("Filesystem root cannot be used.");
  }

  return path.join(
    parent,
    `${path.basename(directory)}-staging`
  );
}

function getStagingDirectory(downloadDirectory, recordId) {
  if (typeof recordId !== "string" || !recordId.trim()) {
    throw new Error("Invalid record ID.");
  }

  const hash = crypto
    .createHash("sha256")
    .update(recordId)
    .digest("hex");

  return path.join(
    getStagingRoot(downloadDirectory),
    hash
  );
}

async function createStagingDirectory(
  downloadDirectory,
  recordId
) {
  const directory = getStagingDirectory(
    downloadDirectory,
    recordId
  );

  await fs.mkdir(directory, {
    recursive: true
  });

  return directory;
}

module.exports = {
  getStagingRoot,
  getStagingDirectory,
  createStagingDirectory
};