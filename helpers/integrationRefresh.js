/**
 * @fileoverview Daily refresh of saved hub snapshots (games, films, books, music, videos), so
 * cards stay current without OAuth. Strava is skipped: it stores a link or Strava's own widget.
 */

const User = require('../models/userModels')
const { READERS } = require('./integrationReaders')

/** Snapshots older than this are refreshed. */
const STALE_AFTER_MS = 20 * 60 * 60 * 1000

/** Users refreshed per run, so one run stays well inside the function time limit. */
const USERS_PER_RUN = 150

/** Reads in flight at once. */
const CONCURRENCY = 6

const SKIPPED = ['strava']

/**
 * Runs tasks with a fixed number in flight.
 * @param tasks - Functions that return promises.
 * @param limit - Tasks in flight at once.
 * @returns Resolves when every task has settled.
 */
async function runPool(tasks, limit) {
    let next = 0
    /**
     * Takes the next task until none are left.
     * @returns Resolves when the queue is empty.
     */
    const worker = async () => {
        while (next < tasks.length) {
            const task = tasks[next]
            next += 1
            await task()
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
}

/**
 * Re-reads stale hub snapshots. A failed read keeps the old snapshot and waits for the next run.
 * @param options - `now` (for tests), `limit` users per run, `concurrency`.
 * @returns Counts of refreshed and failed snapshots.
 */
async function refreshStaleIntegrations({ now = new Date(), limit = USERS_PER_RUN, concurrency = CONCURRENCY } = {}) {
    const cutoff = new Date(now.getTime() - STALE_AFTER_MS)
    const staleEntry = {
        provider: { $nin: SKIPPED },
        $or: [{ fetchedAt: { $lt: cutoff } }, { fetchedAt: { $exists: false } }],
    }
    const users = await User.find({ integrations: { $elemMatch: staleEntry } })
        .select('integrations')
        .limit(limit)
        .lean()

    const result = { refreshed: 0, failed: 0 }
    const tasks = []
    for (const user of users) {
        for (const entry of user.integrations || []) {
            if (SKIPPED.includes(entry.provider) || !READERS[entry.provider]) continue
            if (entry.fetchedAt && new Date(entry.fetchedAt) >= cutoff) continue
            tasks.push(async () => {
                const filter = { _id: user._id, 'integrations.provider': entry.provider }
                try {
                    const snapshot = await READERS[entry.provider](entry.url)
                    await User.updateOne(filter, {
                        $set: { 'integrations.$': { provider: entry.provider, ...snapshot, fetchedAt: now } },
                    })
                    result.refreshed += 1
                } catch {
                    await User.updateOne(filter, { $set: { 'integrations.$.fetchedAt': now } })
                    result.failed += 1
                }
            })
        }
    }
    await runPool(tasks, concurrency)
    return result
}

module.exports = { STALE_AFTER_MS, refreshStaleIntegrations }
