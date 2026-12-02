
const readline = require(
    "node:readline/promises"
);

const {
    acquireLock,
    releaseLock
} = require("./src/lock.js");

const {
    createBackup,
    listBackups,
    verifyBackup,
    restoreBackup
} = require("./src/backupManager.js");


function showHelp() {
    console.log(`
RSS Download Manager - Backup Tool

Commands:

node backup.js create

node backup.js list

node backup.js verify "backup-name"

node backup.js restore "backup-name"

node backup.js help
`);
}


async function confirmRestore(name) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    try {
        console.log(
            "\nWARNING: This replaces your current posts.json."
        );

        console.log(
            "Posts discovered after this backup may be lost from history."
        );

        console.log(
            "Your current files will be preserved before restoration."
        );

        console.log(
            "\nSelected backup:",
            name
        );

        const answer = await rl.question(
            '\nType RESTORE to continue: '
        );

        return answer.trim() === "RESTORE";

    } finally {
        rl.close();
    }
}


async function main() {
    const command = process.argv[2];

    const name = process.argv[3];

    switch (command) {
        case "create": {
            const result = createBackup();

            console.log(
                "\nBackup created successfully."
            );

            console.log(
                "Name:",
                result.name
            );

            console.log(
                "Location:",
                result.backupPath
            );

            break;
        }

        case "list": {
            const backups = listBackups();

            console.log(
                "\nAvailable backups:",
                backups.length
            );

            for (const backup of backups) {
                console.log(backup);
            }

            break;
        }

        case "verify": {
            const result = verifyBackup(name);

            console.log(
                "\nBackup verification successful."
            );

            console.log(
                "Backup:",
                result.name
            );

            break;
        }

        case "restore": {
            verifyBackup(name);

            const confirmed =
                await confirmRestore(name);

            if (!confirmed) {
                console.log(
                    "Restore cancelled."
                );

                return;
            }

            const result = restoreBackup(name);

            console.log(
                "\nRestore completed successfully."
            );

            console.log(
                "Previous files preserved at:",
                result.recoveryPath
            );

            break;
        }

        default:
            showHelp();
    }
}


async function runApplication() {
    acquireLock(
        "rss-backup-manager"
    );

    try {
        await main();

    } finally {
        releaseLock();
    }
}


runApplication().catch(error => {
    console.error(
        "\nBackup error:",
        error.message
    );

    process.exitCode = 1;
});
