const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const {
  getDownloadStatus,
  inspectStoredFile,
  reconcileStoredFiles,
  reconcilePartialFiles,
  reconcileDownloadProgress,
  isTemporaryDownloadError,
  createRetrySchedule,
} = require("../src/downloadStatus.js");

test("Inspect stored files", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "download-status-"),
  );

  try {
    const validFile = path.join(directory, "sample.bin");

    await fs.writeFile(validFile, Buffer.alloc(100));

    assert.deepEqual(await inspectStoredFile(validFile), {
      exists: true,
      valid: true,
      size: 100,
    });

    const emptyFile = path.join(directory, "empty.bin");

    await fs.writeFile(emptyFile, "");

    assert.deepEqual(await inspectStoredFile(emptyFile), {
      exists: true,
      valid: false,
      size: 0,
    });

    assert.deepEqual(
      await inspectStoredFile(path.join(directory, "missing.bin")),
      {
        exists: false,
        valid: false,
        size: 0,
      },
    );

    assert.deepEqual(await inspectStoredFile(directory), {
      exists: true,
      valid: false,
      size: 0,
    });
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("Reconcile stored file records", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "reconciliation-"));

  try {
    await fs.writeFile(path.join(directory, "sample1.bin"), Buffer.alloc(100));

    await fs.writeFile(path.join(directory, "sample2.bin"), Buffer.alloc(200));

    await fs.writeFile(path.join(directory, "invalid.bin"), Buffer.alloc(50));

    const records = [
      {
        fileName: "sample1.bin",
        size: 100,
      },
      {
        fileName: "sample2.bin",
        size: 200,
      },
      {
        fileName: "invalid.bin",
        size: 500,
      },
      {
        fileName: "missing.bin",
        size: 100,
      },
    ];

    const result = await reconcileStoredFiles(directory, records);

    assert.equal(result.completedFiles, 2);

    assert.equal(result.completedBytes, 300);

    assert.equal(result.missingFiles, 1);

    assert.equal(result.invalidFiles, 1);

    assert.ok(result.lastVerifiedAt);
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("Reconcile partial files", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "partial-files-"));

  try {
    await fs.writeFile(
      path.join(directory, "sample.bin.part"),
      Buffer.alloc(100),
    );

    await fs.writeFile(
      path.join(directory, "sample.bin.part.json"),
      JSON.stringify({
        fileName: "sample.bin",
        totalBytes: 500,
      }),
    );

    await fs.writeFile(path.join(directory, "empty.bin.part"), "");

    await fs.writeFile(
      path.join(directory, "unknown.bin.part"),
      Buffer.alloc(200),
    );

    await fs.writeFile(
      path.join(directory, "invalid.bin.part"),
      Buffer.alloc(300),
    );

    await fs.writeFile(
      path.join(directory, "invalid.bin.part.json"),
      "invalid JSON",
    );

    await fs.writeFile(
      path.join(directory, "unrelated.bin"),
      Buffer.alloc(1000),
    );

    const result = await reconcilePartialFiles(directory);

    assert.equal(result.partialFiles, 1);
    assert.equal(result.partialBytes, 100);
    assert.equal(result.emptyPartialFiles, 1);
    assert.equal(result.unverifiablePartialFiles, 2);
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("Reconcile combined file progress", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "combined-progress-"),
  );

  try {
    await fs.writeFile(path.join(directory, "complete.bin"), Buffer.alloc(500));

    await fs.writeFile(
      path.join(directory, "sample.bin.part"),
      Buffer.alloc(200),
    );

    await fs.writeFile(
      path.join(directory, "sample.bin.part.json"),
      JSON.stringify({
        fileName: "sample.bin",
        totalBytes: 1000,
      }),
    );

    const records = [
      {
        fileName: "complete.bin",
        size: 500,
      },
    ];

    const result = await reconcileDownloadProgress(directory, records);

    assert.equal(result.completedFiles, 1);
    assert.equal(result.completedBytes, 500);

    assert.equal(result.partialFiles, 1);
    assert.equal(result.partialBytes, 200);

    assert.equal(result.missingFiles, 0);
    assert.equal(result.invalidFiles, 0);

    assert.ok(result.lastVerifiedAt);
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("New post has default download status", () => {
  const post = {
    status: "pending",
  };

  const result = getDownloadStatus(post);

  assert.equal(result.status, "not_started");
  assert.equal(result.totalFiles, 0);
  assert.equal(result.completedFiles, 0);
  assert.equal(result.retryRequired, false);
});

test("Partial download preserves completed file count", () => {
  const post = {
    status: "pending",
    download: {
      status: "partial",
      totalFiles: 5,
      completedFiles: 1,
      failedFiles: 1,
      retryRequired: true,
    },
  };

  const result = getDownloadStatus(post);

  assert.equal(post.status, "pending");
  assert.equal(result.status, "partial");
  assert.equal(result.totalFiles, 5);
  assert.equal(result.completedFiles, 1);
  assert.equal(result.failedFiles, 1);
  assert.equal(result.retryRequired, true);
});

test("Missing preferred host has distinct status", () => {
  const post = {
    status: "pending",
    download: {
      status: "no_preferred_host",
      totalFiles: 0,
    },
  };

  const result = getDownloadStatus(post);

  assert.equal(post.status, "pending");
  assert.equal(result.status, "no_preferred_host");
  assert.equal(result.completedFiles, 0);
});

test("Failed download preserves failure reason", () => {
  const post = {
    status: "pending",
    download: {
      status: "failed",
      totalFiles: 5,
      completedFiles: 0,
      failedFiles: 1,
      lastError: "DOWNLOAD_TIMEOUT",
      retryRequired: true,
    },
  };

  const result = getDownloadStatus(post);

  assert.equal(result.status, "failed");
  assert.equal(result.completedFiles, 0);
  assert.equal(result.lastError, "DOWNLOAD_TIMEOUT");
  assert.equal(result.retryRequired, true);
});

test("Interrupted status preserves previous progress", () => {
  const post = {
    status: "pending",
    download: {
      status: "interrupted",
      totalFiles: 5,
      completedFiles: 2,
      partialFiles: 1,
      partialBytes: 500,
      retryRequired: true,
    },
  };

  const result = getDownloadStatus(post);

  assert.equal(result.status, "interrupted");
  assert.equal(result.completedFiles, 2);
  assert.equal(result.partialFiles, 1);
  assert.equal(result.partialBytes, 500);
  assert.equal(result.retryRequired, true);
});


test("Network disconnection is automatically retryable", () => {
  assert.equal(
    isTemporaryDownloadError({
      code: "ENETUNREACH",
    }),
    true
  );
});

test("Connection reset is automatically retryable", () => {
  assert.equal(
    isTemporaryDownloadError({
      code: "ECONNRESET",
    }),
    true
  );
});

test("Temporary DNS failure is automatically retryable", () => {
  assert.equal(
    isTemporaryDownloadError({
      code: "EAI_AGAIN",
    }),
    true
  );
});

test("Nested network error is automatically retryable", () => {
  assert.equal(
    isTemporaryDownloadError({
      cause: {
        code: "ECONNRESET",
      },
    }),
    true
  );
});

test("Permanent errors require manual retry", () => {
  for (const code of [
    "FILE_NOT_FOUND",
    "ENOSPC",
    "EACCES",
    "COMPLETED_FILE_INVALID",
    "PRECONDITION_FAILED",
    "UNKNOWN_ERROR",
  ]) {
    const result = createRetrySchedule({ code });

    assert.equal(result.retryMode, "manual");
    assert.equal(result.nextRetryAt, null);
  }
});

test("Automatic retry uses five-minute cooldown", () => {
  const before = Date.now();

  const result = createRetrySchedule({
    code: "ECONNRESET",
  });

  assert.equal(result.retryMode, "automatic");

  assert.equal(result.retryRequired, true);

  assert.equal(result.automaticRetryCount, 1);

  assert.ok(
    Date.parse(result.nextRetryAt) >=
      before + 300000
  );
});

test("Respect longer server retry delay", () => {
  const before = Date.now();

  const result = createRetrySchedule({
    code: "RATE_LIMITED",
    retryAfterMs: 600000,
  });

  assert.ok(
    Date.parse(result.nextRetryAt) >=
      before + 600000
  );
});

test("Automatic retry counter increments", () => {
  const result = createRetrySchedule(
    {
      code: "SERVER_ERROR",
    },
    4
  );

  assert.equal(result.automaticRetryCount, 5);
});

test("Wrapped network errors are automatically retryable", () => {
  assert.equal(
    isTemporaryDownloadError({
      code: "NETWORK_ERROR",
    }),
    true
  );
});

test("Deeply nested network errors are recognized", () => {
  assert.equal(
    isTemporaryDownloadError({
      cause: {
        cause: {
          code: "ECONNRESET",
        },
      },
    }),
    true
  );
});

test("Temporary DNS resolution failures are recognized", () => {
  assert.equal(
    isTemporaryDownloadError({
      code: "ENOTFOUND",
    }),
    true
  );
});

test("Temporarily locked download folders are retryable", () => {
  assert.equal(
    isTemporaryDownloadError({
      code: "DOWNLOAD_FOLDER_LOCKED",
    }),
    true
  );
});

test("Circular error causes do not cause infinite loops", () => {
  const error = new Error("Unknown failure");

  error.cause = error;

  assert.equal(
    isTemporaryDownloadError(error),
    false
  );
});

test("Disk full errors remain manual retry only", () => {
  assert.equal(
    isTemporaryDownloadError({
      code: "DISK_FULL",
    }),
    false
  );
});