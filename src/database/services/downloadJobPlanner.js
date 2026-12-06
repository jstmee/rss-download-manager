const {
    createDownloadJob,
    assignJobHost,
    requestJobRetry
} = require("../repositories/downloads");


// =====================================
// GET ELIGIBLE AUTOMATIC LINKS
// =====================================

async function getEligibleAutomaticLinks(
    postId,
    db
) {
    const result = await db.query(
        `
        SELECT
            pl.id,
            pl.url,
            pl.host_id,
            h.code AS host_code,
            h.priority

        FROM post_links pl

        JOIN hosts h
            ON h.id = pl.host_id

        WHERE pl.post_id = $1

          AND h.enabled = TRUE

          AND h.automatic_download_enabled = TRUE

          AND pl.status IN (
              'unknown',
              'available'
          )

        ORDER BY
            h.priority ASC,
            h.id ASC,
            pl.position ASC,
            pl.id ASC
        `,
        [postId]
    );

    return result.rows;
}


// =====================================
// PLAN DOWNLOAD JOB
// =====================================

async function planDownloadJob(
    {
        post,
        previousEligibleLinks = [],
        reactivated = false
    },
    db
) {
    if (post.status !== "pending") {
        return {
            action: "skipped",
            job: null
        };
    }

    const eligibleLinks =
        await getEligibleAutomaticLinks(
            post.id,
            db
        );

    const preferredHostId =
        eligibleLinks[0]?.host_id ?? null;

    const existingResult = await db.query(
        `
        SELECT *

        FROM download_jobs

        WHERE post_id = $1

          AND status NOT IN (
              'completed',
              'cancelled'
          )

        FOR UPDATE
        `,
        [post.id]
    );

    const existingJob =
        existingResult.rows[0];


    // No existing active job.

    if (!existingJob) {
        const result =
            await createDownloadJob(
                {
                    postId: post.id,

                    hostId: preferredHostId
                },
                db
            );

        return {
            action: result.isNew
                ? "created"
                : "unchanged",

            job: result.job
        };
    }


    // Never interrupt an active download.

    if (existingJob.status === "downloading") {
        return {
            action: "unchanged",
            job: existingJob
        };
    }


    // A previously unsupported post now
    // has an automatic download host.

    if (
        existingJob.status ===
            "no_preferred_host" &&
        preferredHostId !== null
    ) {
        const updatedJob =
            await assignJobHost(
                existingJob.id,
                preferredHostId,
                db
            );

        return {
            action: updatedJob
                ? "host_assigned"
                : "unchanged",

            job: updatedJob || existingJob
        };
    }


    // Detect new eligible links belonging
    // to the job's existing host.

    const previousLinkIds = new Set(
        previousEligibleLinks.map(
            link => String(link.id)
        )
    );

    const currentHostLinks =
        eligibleLinks.filter(
            link =>
                String(link.host_id) ===
                String(existingJob.host_id)
        );

    const hasNewEligibleLinks =
        currentHostLinks.some(
            link =>
                !previousLinkIds.has(
                    String(link.id)
                )
        );


    // Requeue failed or interrupted jobs
    // when meaningful new links appear.

    const retryableStatuses = [
        "failed",
        "partial",
        "interrupted"
    ];

    if (
        retryableStatuses.includes(
            existingJob.status
        ) &&
        currentHostLinks.length > 0 &&
        (
            hasNewEligibleLinks ||
            reactivated
        )
    ) {
        const updatedJob =
            await requestJobRetry(
                existingJob.id,
                db
            );

        return {
            action: updatedJob
                ? "requeued"
                : "unchanged",

            job: updatedJob || existingJob
        };
    }


    // Preserve the existing job.

    return {
        action: "unchanged",
        job: existingJob
    };
}


module.exports = {
    getEligibleAutomaticLinks,
    planDownloadJob
};