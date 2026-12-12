/**
 * @fileoverview Daily check of every saved hub app and Pinterest board. Working links get a fresh
 * snapshot. A link whose page is gone or private is marked broken: the card hides it from other
 * people and asks the owner to update it. A site that just doesn't answer is retried, and only
 * marked broken after several days in a row.
 */

const User = require('../models/userModels')
const { GONE_STATUSES, READERS } = require('./integrationReaders')
const { loadPinterestBoard } = require('./pinterestBoard')

/** Snapshots older than this are checked again. */
const STALE_AFTER_MS = 20 * 60 * 60 * 1000

/** Days in a row a site can fail to answer before the link counts as broken. */
const UNREACHABLE_AFTER_FAILURES = 3

/** Users checked per run, so one run stays well inside the function time limit. */
const USERS_PER_RUN = 150

/** Reads in flight at once. */
const CONCURRENCY = 6

/**
 * Sorts a failed read into a broken reason, or null when it may work tomorrow.
 * @param error - Error thrown by a reader.
 * @returns 'gone', 'private', or null.
 */
function failureReason(error) {
    if (GONE_STATUSES.includes(error?.upstreamStatus)) return 'gone'
    const message = String(error?.message || '')
    if (/couldn't find/i.test(message)) return 'gone'
    if (/private/i.test(message)) return 'private'
    return null
}

/**
 * Health fields to save after a failed read.
 * @param entry - Saved entry (hub app or Pinterest board).
 * @param error - Error thrown by the reader.
 * @param now - Run time.
 * @returns Fields to set on the entry.
 */
function failureUpdate(entry, error, now) {
    const failCount = (entry.failCount || 0) + 1
    const reason =
        failureReason(error) || (failCount >= UNREACHABLE_AFTER_FAILURES ? 'unreachable' : null)
    const update = { fetchedAt: now, failCount }
    if (reason) {
        update.brokenAt = entry.brokenAt || now
        update.brokenReason = reason
    }
    return update
}

/**
 * Prefixes each key for a positional or nested `$set`.
 * @param prefix - Path such as `integrations.$` or `pinterestBoard`.
 * @param fields - Fields to set.
 * @returns The `$set` object.
 */
function prefixed(prefix, fields) {
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => [`${prefix}.${key}`, value]))
}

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
 * Whether a saved entry is due for a check.
 * @param entry - Saved entry.
 * @param cutoff - Entries fetched before this are due.
 * @returns True when due.
 */
function isDue(entry, cutoff) {
    return Boolean(entry?.url) && (!entry.fetchedAt || new Date(entry.fetchedAt) < cutoff)
}

/**
 * Checks and refreshes stale hub apps and Pinterest boards.
 * @param options - `now` (for tests), `limit` users per run, `concurrency`.
 * @returns Counts of refreshed, failed and newly broken links.
 */
async function refreshStaleIntegrations({ now = new Date(), limit = USERS_PER_RUN, concurrency = CONCURRENCY } = {}) {
    const cutoff = new Date(now.getTime() - STALE_AFTER_MS)
    const stale = { $or: [{ fetchedAt: { $lt: cutoff } }, { fetchedAt: { $exists: false } }] }
    const users = await User.find({
        $or: [
            { integrations: { $elemMatch: stale } },
            { 'pinterestBoard.url': { $exists: true }, ...prefixedQuery('pinterestBoard', stale) },
        ],
    })
        .select('integrations pinterestBoard')
        .limit(limit)
        .lean()

    const result = { refreshed: 0, failed: 0, broken: 0 }
    const tasks = []

    /**
     * Records a failed read.
     * @param entry - Saved entry.
     * @param error - Reader error.
     * @param save - Saves the health fields.
     * @returns Resolves once saved.
     */
    const recordFailure = async (entry, error, save) => {
        const update = failureUpdate(entry, error, now)
        await save(update)
        result.failed += 1
        if (update.brokenAt && !entry.brokenAt) result.broken += 1
    }

    for (const user of users) {
        for (const entry of user.integrations || []) {
            if (!READERS[entry.provider] || !isDue(entry, cutoff)) continue
            const filter = { _id: user._id, 'integrations.provider': entry.provider }
            tasks.push(async () => {
                try {
                    const snapshot = await READERS[entry.provider](entry.embedUrl || entry.url)
                    await User.updateOne(filter, {
                        $set: { 'integrations.$': { provider: entry.provider, ...snapshot, fetchedAt: now } },
                    })
                    result.refreshed += 1
                } catch (error) {
                    await recordFailure(entry, error, (update) =>
                        User.updateOne(filter, { $set: prefixed('integrations.$', update) })
                    )
                }
            })
        }
        const board = user.pinterestBoard
        if (board && isDue(board, cutoff)) {
            tasks.push(async () => {
                try {
                    const fresh = await loadPinterestBoard(board.url)
                    await User.updateOne({ _id: user._id }, { $set: { pinterestBoard: { ...fresh, fetchedAt: now } } })
                    result.refreshed += 1
                } catch (error) {
                    await recordFailure(board, error, (update) =>
                        User.updateOne({ _id: user._id }, { $set: prefixed('pinterestBoard', update) })
                    )
                }
            })
        }
    }
    await runPool(tasks, concurrency)
    return result
}

/**
 * Prefixes the fields of a `$or` staleness query for an embedded document.
 * @param prefix - Embedded document path.
 * @param query - `{ $or: [...] }` on the document's own fields.
 * @returns The prefixed query.
 */
function prefixedQuery(prefix, query) {
    return { $or: query.$or.map((clause) => prefixed(prefix, clause)) }
}

module.exports = { STALE_AFTER_MS, UNREACHABLE_AFTER_FAILURES, refreshStaleIntegrations }
