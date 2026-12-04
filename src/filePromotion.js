const fs = require("node:fs/promises");
const path = require("node:path");

async function getFileStats(filePath) {
  try {
    return await fs.lstat(filePath, {
      bigint: true,
    });
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  }
}

function isSameFile(first, second) {
  return (
    first.ino !== 0n &&
    first.dev === second.dev &&
    first.ino === second.ino
  );
}

function validatePath(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.includes("\0")
  ) {
    throw new Error("Invalid file path.");
  }

  return path.resolve(value);
}

async function promoteFile(
  sourcePath,
  destinationDirectory,
  expectedSize
) {
  if (
    !Number.isSafeInteger(expectedSize) ||
    expectedSize <= 0
  ) {
    throw new Error("Invalid expected file size.");
  }

  const source = validatePath(sourcePath);
  const directory = validatePath(
    destinationDirectory
  );

  const fileName = path.basename(source);
  const destination = path.join(directory, fileName);

  if (source === destination) {
    throw new Error(
      "Source and destination must be different."
    );
  }

  const stats = await fs.lstat(source, {
    bigint: true,
  });

  if (!stats.isFile()) {
    throw new Error("Source must be a regular file.");
  }

  if (stats.size !== BigInt(expectedSize)) {
    throw new Error("Source file size mismatch.");
  }

  const directoryStats = await getFileStats(directory);

  if (
    directoryStats &&
    !directoryStats.isDirectory()
  ) {
    throw new Error(
      "Destination must be a regular directory."
    );
  }

  await fs.mkdir(directory, {
    recursive: true,
  });

  let recovered = false;

  try {
    await fs.link(source, destination);
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw error;
    }

    const destinationStats =
      await getFileStats(destination);

    if (
      !destinationStats ||
      !destinationStats.isFile() ||
      !isSameFile(stats, destinationStats)
    ) {
      throw error;
    }

    recovered = true;
  }

  await fs.unlink(source);

  return {
    fileName,
    filePath: destination,
    size: Number(stats.size),
    recovered,
  };
}

module.exports = {
  promoteFile,
};