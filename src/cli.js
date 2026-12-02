const readline = require("node:readline/promises");

const VALID_COMMANDS = new Set(["D", "A", "S", "I", "L", "F", "Q"]);

const controllers = new WeakMap();

function createCLI() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const controller = new AbortController();

  controllers.set(rl, controller);

  rl.once("close", () => {
    controller.abort();
  });

  return rl;
}

async function askQuestion(rl, message) {
  const controller = controllers.get(rl);

  if (!controller) {
    throw new Error("Unknown CLI interface");
  }

  if (controller.signal.aborted) {
    return null;
  }

  try {
    return await rl.question(message, {
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      return null;
    }

    throw error;
  }
}

async function askCommand(rl) {
  while (true) {
    const answer = await askQuestion(rl, "\nEnter command: ");

    if (answer === null) {
      return "Q";
    }

    const command = answer.trim().toUpperCase();

    if (VALID_COMMANDS.has(command)) {
      return command;
    }

    console.log("Invalid command. Please enter D, A, S, I, L, F or Q.");
  }
}

async function askConfirmation(rl, message) {
  while (true) {
    const answer = await askQuestion(rl, message + " (Y/N): ");

    if (answer === null) {
      return false;
    }

    const value = answer.trim().toUpperCase();

    if (value === "Y" || value === "YES") {
      return true;
    }

    if (value === "N" || value === "NO") {
      return false;
    }

    console.log("Please enter Y or N.");
  }
}

function closeCLI(rl) {
  const controller = controllers.get(rl);

  if (!controller) {
    return;
  }

  controller.abort();

  rl.close();
}

async function askIgnoreReason(rl) {
  console.log("\nWhy do you want to ignore this post?");

  console.log("[1] All download links are dead");
  console.log("[2] Not interested in this post");
  console.log("[3] Other reason");
  console.log("[4] Cancel");

  const reasons = {
    1: "dead-links",
    2: "not-interested",
    3: "other",
  };

  while (true) {
    const answer = await askQuestion(rl, "Select reason: ");

    if (answer === null) {
      return null;
    }

    const choice = answer.trim();

    if (choice === "4") {
      return null;
    }

    if (Object.hasOwn(reasons, choice)) {
      return reasons[choice];
    }

    console.log("Invalid choice. Please enter 1, 2, 3 or 4.");
  }
}

module.exports = {
  createCLI,
  askCommand,
  askConfirmation,
  askIgnoreReason,
  closeCLI,
};
