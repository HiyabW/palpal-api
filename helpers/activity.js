/**
 * @fileoverview Throttled "last active" stamp (KAN-190) that feeds the activity bonus in feed
 * ranking without a write on every request.
 */

const User = require('../models/userModels')

/**
 * Minimum time between two stamps for the same user.
 */
const ACTIVITY_THROTTLE_MS = 15 * 60 * 1000

/**
 * Sets `lastActiveAt` to now unless it was already set in the last 15 minutes. One conditional
 * update on `_id`, so a throttled call matches nothing and writes nothing.
 * @param userId - User id.
 * @param now - Current time.
 * @returns Resolves once done; failures are logged, never thrown, so they cannot break a request.
 */
async function markActive(userId, now = new Date()) {
    const cutoff = new Date(now.getTime() - ACTIVITY_THROTTLE_MS)
    try {
        await User.updateOne(
            {
                _id: userId,
                $or: [{ lastActiveAt: { $lt: cutoff } }, { lastActiveAt: { $exists: false } }, { lastActiveAt: null }],
            },
            { $set: { lastActiveAt: now } }
        )
    } catch (err) {
        console.error('[activity] markActive failed', err?.message)
    }
}

module.exports = { ACTIVITY_THROTTLE_MS, markActive }
