/**
 * @fileoverview Builds the apple-app-site-association document that lets shared profile
 * links open the iOS app (KAN-166). Gated by the Apple feature flag `SSO_APPLE_ENABLED`,
 * which stays off until the paid Apple Developer membership exists.
 */
const { isProviderEnabled } = require('./ssoVerify')

const DEFAULT_BUNDLE_ID = 'com.padpal.app'
const LINK_PATHS = [{ '/': '/viewProfile', comment: 'Shared profile links' }]

/**
 * The AASA document, or null while the Apple flag is off or the Team ID is unset.
 * @returns The applinks document, or null.
 */
function appleAppSiteAssociation() {
    const teamId = String(process.env.APPLE_TEAM_ID || '').trim()
    if (!isProviderEnabled('apple') || !teamId) return null
    const bundleId = String(process.env.APPLE_BUNDLE_ID || '').trim() || DEFAULT_BUNDLE_ID
    return {
        applinks: {
            details: [{ appIDs: [`${teamId}.${bundleId}`], components: LINK_PATHS }],
        },
    }
}

module.exports = { appleAppSiteAssociation }
