const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { spawn } = require("node:child_process");



// Download directory configuration

function legacyDownloadDirectory() {
  return path.resolve(__dirname, "..", require("../config.json").downloadDirectory);
}

const MAX_FOLDER_LENGTH = 100;

// 1. Remove invalid Windows folder name characters

function sanitizeFolderName(name) {
  let cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .trim()
    .replace(/[. ]+$/g, "");

  if (!cleaned) {
    cleaned = "unknown";
  }

  if (/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(cleaned)) {
    cleaned = "_" + cleaned;
  }

  return cleaned;
}

// 2. Generate a short website code

function getWebsiteCode(website) {
  const hostname = website.toLowerCase().replace(/^www\./, "");

  const parts = hostname.split(".");

  return sanitizeFolderName(parts[0]);
}

// 3. Limit folder name length safely

function truncateFolderName(name, maxLength) {
  let result = "";
  let totalBytes = 0;

  for (const character of name) {
    const characterBytes = Buffer.byteLength(character, "utf8");

    if (totalBytes + characterBytes > maxLength) {
      break;
    }

    result += character;
    totalBytes += characterBytes;
  }

  return result.replace(/[. ]+$/g, "");
}

function getFirstTitleWord(title) {
  if (typeof title !== "string") {
    return "";
  }

  const firstWord = title
    .trim()
    .split(/[-_\s]+/)
    .find(Boolean);

  if (!firstWord) {
    return "";
  }

  const cleaned = firstWord
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
    .replace(/[. ]+$/g, "");

  return Array.from(cleaned).slice(0, 50).join("");
}

// 4. Generate a folder name for a post

function generateFolderName(post) {
  const websiteCode = getWebsiteCode(post.website);

  const feedCode = sanitizeFolderName(
    post.feedCode ?? "unknown"
  );

  const prefix =
    websiteCode + "_" + feedCode + "_" + post.postId;

  if (Buffer.byteLength(prefix, "utf8") > MAX_FOLDER_LENGTH - 9) {
    throw new Error("Post folder prefix is too long");
  }

  const firstWord = getFirstTitleWord(post.title);

  if (!firstWord) {
    return prefix;
  }

  const folderName = prefix + "_" + firstWord;

  return truncateFolderName(
    folderName,
    MAX_FOLDER_LENGTH
  );
}

// 5. Assign a unique folder name

function assignFolderName(post, allPosts) {
  if (post.folderName) {
    return post.folderName;
  }

  const usedNames = new Set(
    allPosts
      .filter((item) => item.uniqueId !== post.uniqueId)
      .map((item) => item.folderName)
      .filter(Boolean)
      .map((name) => name.toLowerCase()),
  );

  const baseName = generateFolderName(post);

  let candidate = baseName;

  let attempt = 0;

  while (
    usedNames.has(candidate.toLowerCase()) ||
    fs.existsSync(path.join(legacyDownloadDirectory(), candidate))
  ) {
    attempt++;

    const hash = crypto
      .createHash("sha256")
      .update(post.uniqueId + ":" + attempt)
      .digest("hex")
      .slice(0, 8);

    const suffix = "-" + hash;

    candidate =
      truncateFolderName(baseName, MAX_FOLDER_LENGTH - suffix.length) + suffix;
  }

  return candidate;
}

function getPathInfo(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  }
}

function isPathInsideDirectory(parentPath, childPath) {
  const relative = path.relative(parentPath, childPath);

  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative)
  );
}

// 6. Get the absolute download folder path

function getDownloadFolder(post) {
  const folderName = post?.folderName;

  if (typeof folderName !== "string" || folderName.length === 0) {
    throw new Error("Invalid folder name");
  }

  if (
    folderName === "." ||
    folderName === ".." ||
    path.isAbsolute(folderName) ||
    path.win32.isAbsolute(folderName) ||
    folderName.includes("/") ||
    folderName.includes("\\") ||
    /[<>:"|?*\x00-\x1F]/.test(folderName) ||
    /[. ]$/.test(folderName) ||
    /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(folderName)
  ) {
    throw new Error("Invalid or unsafe folder name");
  }

  const folderPath = path.resolve(legacyDownloadDirectory(), folderName);

  if (!isPathInsideDirectory(legacyDownloadDirectory(), folderPath)) {
    throw new Error("Download folder is outside download directory");
  }

  return folderPath;
}

function validateDownloadFolder(post) {
  const folderPath = getDownloadFolder(post);

  const rootInfo = getPathInfo(legacyDownloadDirectory());

  if (!rootInfo) {
    return {
      exists: false,
      folderPath,
    };
  }

  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error("Unsafe download root directory");
  }

  const folderInfo = getPathInfo(folderPath);

  if (!folderInfo) {
    return {
      exists: false,
      folderPath,
    };
  }

  if (folderInfo.isSymbolicLink()) {
    throw new Error("Download folder is a symbolic link or junction");
  }

  if (!folderInfo.isDirectory()) {
    const error = new Error("Download folder path is not a directory");

    error.code = "ERR_DOWNLOAD_NOT_DIRECTORY";

    throw error;
  }

  const realRoot = fs.realpathSync(legacyDownloadDirectory());

  const realFolder = fs.realpathSync(folderPath);

  if (!isPathInsideDirectory(realRoot, realFolder)) {
    throw new Error("Resolved download folder is outside download directory");
  }

  return {
    exists: true,
    folderPath,
  };
}

// 7. Create the download folder

function createDownloadFolder(post) {
  const folderPath = getDownloadFolder(post);

  const rootInfo = getPathInfo(legacyDownloadDirectory());

  if (rootInfo) {
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
      throw new Error("Unsafe download root directory");
    }
  } else {
    fs.mkdirSync(legacyDownloadDirectory(), { recursive: true });
  }

  const validation = validateDownloadFolder(post);

  if (!validation.exists) {
    try {
      fs.mkdirSync(folderPath);
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
    }
  }

  const finalValidation = validateDownloadFolder(post);

  if (!finalValidation.exists) {
    throw new Error("Failed to create download folder");
  }

  return folderPath;
}

// 8. Open the download folder in Windows Explorer

function openDownloadFolder(post) {
  const validation = validateDownloadFolder(post);

  if (!validation.exists) {
    throw new Error("Download folder does not exist");
  }

  const child = spawn(
    "explorer.exe",

    [validation.folderPath],

    {
      detached: true,

      stdio: "ignore",
    },
  );

  child.on("error", (error) => {
    console.error("Failed to open download folder:", error.message);
  });

  child.unref();
}

// 9. Inspect downloaded files recursively

function inspectDownloadFolder(post) {
  const result = {
    exists: false,

    totalFiles: 0,

    totalBytes: 0,

    completedFiles: [],

    incompleteFiles: [],

    unsafeEntries: [],

    errors: [],

    ready: false,
  };

  const incompleteExtensions = new Set([
    ".part",
    ".crdownload",
    ".tmp",
    ".download",
    ".aria2",
  ]);

  let folderPath;

  try {
    const validation = validateDownloadFolder(post);

    if (!validation.exists) {
      return result;
    }

    folderPath = validation.folderPath;

    result.exists = true;
  } catch (error) {
    if (error.code === "ERR_DOWNLOAD_NOT_DIRECTORY") {
      throw error;
    }

    result.errors.push(error.message);

    return result;
  }

  // =====================================
  // RECURSIVE DIRECTORY SCANNING
  // =====================================

  function scanDirectory(directory) {
    let entries;

    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      result.errors.push(`${directory}: ${error.message}`);

      return;
    }

    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);

      const relativePath = path.relative(folderPath, entryPath);

      try {
        const info = fs.lstatSync(entryPath);

        if (info.isSymbolicLink()) {
          result.unsafeEntries.push(relativePath);

          continue;
        }

        if (info.isDirectory()) {
          const realDirectory = fs.realpathSync(entryPath);

          const realRoot = fs.realpathSync(folderPath);

          if (!isPathInsideDirectory(realRoot, realDirectory)) {
            result.unsafeEntries.push(relativePath);

            continue;
          }

          scanDirectory(entryPath);

          continue;
        }

        if (!info.isFile()) {
          result.unsafeEntries.push(relativePath);

          continue;
        }
        if (
          directory === folderPath &&
          entry.name.toLowerCase() === ".download-manifest.json"
        ) {
          continue;
        }
        result.totalFiles++;

        result.totalBytes += info.size;

        const extension = path.extname(entry.name).toLowerCase();

        if (
          info.size === 0 ||
          incompleteExtensions.has(extension) ||
          entry.name.toLowerCase().endsWith(".part.json")
        ) {
          result.incompleteFiles.push(relativePath);
        } else {
          result.completedFiles.push(relativePath);
        }
      } catch (error) {
        result.errors.push(`${relativePath}: ${error.message}`);
      }
    }
  }

  scanDirectory(folderPath);

  result.ready =
    result.completedFiles.length > 0 &&
    result.incompleteFiles.length === 0 &&
    result.unsafeEntries.length === 0 &&
    result.errors.length === 0;

  return result;
}

// Export public functions

module.exports = {
  getFirstTitleWord,
  generateFolderName,
  assignFolderName,
  getDownloadFolder,
  createDownloadFolder,
  openDownloadFolder,
  inspectDownloadFolder,
  getPathInfo,
  isPathInsideDirectory,
  validateDownloadFolder,
};