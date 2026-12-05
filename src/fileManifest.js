const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const writeFileAtomic = require("write-file-atomic");

function validateManifest(manifest) {
  if (
    !manifest ||
    typeof manifest !== "object" ||
    manifest.version !== 1 ||
    !Array.isArray(manifest.files)
  ) {
    throw new Error("Invalid manifest structure.");
  }

  const seenNames = new Set();

  for (const file of manifest.files) {
    if (
      !file ||
      typeof file.fileName !== "string" ||
      !file.fileName.trim() ||
      /[<>:"/\\|?*\x00-\x1F]/.test(file.fileName) ||
      /[. ]$/.test(file.fileName) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(file.fileName)
    ) {
      throw new Error("Invalid manifest filename.");
    }

    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error("Invalid manifest file size.");
    }

    const normalizedName = file.fileName.toLowerCase();

    if (seenNames.has(normalizedName)) {
      throw new Error("Duplicate manifest filename.");
    }

    seenNames.add(normalizedName);
  }

  return manifest;
}

function getManifestPath(metadataDirectory, recordId) {
  if (typeof recordId !== "string" || !recordId.trim()) {
    throw new Error("Invalid record ID.");
  }
  const hash = crypto
    .createHash("sha256")
    .update(recordId)
    .digest("hex");

  return path.join(metadataDirectory, `${hash}.json`);
}

async function loadFileManifest(metadataDirectory, recordId) {
  const manifestPath = getManifestPath(metadataDirectory, recordId);

  try {
    const content = await fs.readFile(manifestPath, "utf8");

    return validateManifest(JSON.parse(content));
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        version: 1,
        files: [],
      };
    }

    throw error;
  }
}

async function saveFileManifest(metadataDirectory, recordId, manifest) {
  validateManifest(manifest);
  await fs.mkdir(metadataDirectory, {
    recursive: true,
  });

  const manifestPath = getManifestPath(metadataDirectory, recordId);

  await writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2), {
    fsync: true,
  });
}

module.exports = {
  validateManifest,
  getManifestPath,
  loadFileManifest,
  saveFileManifest,
};
