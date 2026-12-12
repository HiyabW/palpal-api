/**
 * @fileoverview What other people see of someone's hub apps: broken links are left out, and so
 * are the link health fields, which only the owner needs.
 */

/**
 * Removes broken apps and boards from a profile another person is viewing, plus the health
 * fields, which only the owner needs.
 * @param user - Plain user object (mutated).
 * @returns The same object.
 */
function hideBrokenIntegrations(user) {
    if (!user) return user
    if (Array.isArray(user.integrations)) {
        user.integrations = user.integrations
            .filter((entry) => !entry?.brokenAt)
            .map(({ brokenAt, brokenReason, failCount, ...entry }) => entry)
    }
    if (user.pinterestBoard?.brokenAt) {
        delete user.pinterestBoard
    } else if (user.pinterestBoard) {
        const { brokenAt, brokenReason, failCount, ...board } = user.pinterestBoard
        user.pinterestBoard = board
    }
    return user
}

module.exports = { hideBrokenIntegrations }
