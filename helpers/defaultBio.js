/**
 * @fileoverview Starter bio generation for users who finish onboarding without writing one.
 */

const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
]

const HOBBY_PHRASES = {
    gym: 'the gym',
}

const CLEANLINESS_HABITS = {
    'Very Important': 'I keep shared spaces clean',
    'Somewhat Important': 'I do my part to keep things tidy',
}

const PET_HABITS = {
    Yes: 'pets are more than welcome',
    No: "I'd prefer a pet-free place",
}

const SMOKER_HABITS = {
    No: "I'm looking for a smoke-free home",
}

const GUEST_HABITS = {
    'Very Often': 'I love having friends over',
    Sometimes: 'I have friends over now and then',
    Never: "I'm more of a quiet-night-in person",
}

/**
 * Whether a value is nullish or only whitespace.
 * @param value - Value to check.
 * @returns True when blank.
 */
function isBlank(value) {
    return value == null || String(value).trim() === ''
}

/**
 * Where the user is looking: their neighborhood, else the first city's name.
 * @param user - Plain user object.
 * @returns The place, or an empty string.
 */
function placeFor(user) {
    if (!isBlank(user.neighborhood)) return String(user.neighborhood).trim()
    const city = Array.isArray(user.city) ? user.city.find((c) => !isBlank(c)) : user.city
    if (isBlank(city)) return ''
    return String(city).split(',')[0].trim()
}

/**
 * The user's move month, with the year when it is more than ten months away.
 * @param user - Plain user object.
 * @param now - Current date.
 * @returns The month label, or an empty string for missing or past dates.
 */
function moveMonthFor(user, now) {
    if (!user.expectedMoveOut) return ''
    const date = new Date(user.expectedMoveOut)
    if (!Number.isFinite(date.getTime()) || date < now) return ''
    const month = MONTHS[date.getUTCMonth()]
    const monthsAway =
        (date.getUTCFullYear() - now.getUTCFullYear()) * 12 +
        (date.getUTCMonth() - now.getUTCMonth())
    return monthsAway <= 10 ? month : `${month} ${date.getUTCFullYear()}`
}

/**
 * Joins items as natural English ("a, b and c").
 * @param items - Items to join.
 * @returns The joined text.
 */
function joinList(items) {
    if (items.length <= 1) return items.join('')
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/**
 * Uppercases the first character.
 * @param text - Text.
 * @returns The capitalized text.
 */
function capitalize(text) {
    return text ? text[0].toUpperCase() + text.slice(1) : text
}

/**
 * Turns lifestyle preferences into first-person habit phrases.
 * @param user - Plain user object.
 * @returns Habit phrases.
 */
function habitsFor(user) {
    return [
        CLEANLINESS_HABITS[user.cleanlinessPreferences],
        PET_HABITS[user.petPreferences],
        SMOKER_HABITS[user.smokerPreferences],
        GUEST_HABITS[user.guestPreferences],
    ].filter(Boolean)
}

/**
 * Up to four hobbies as lowercase phrases.
 * @param user - Plain user object.
 * @returns Hobby phrases.
 */
function hobbiesFor(user) {
    if (!Array.isArray(user.hobbies)) return []
    return user.hobbies
        .map((hobby) => (typeof hobby === 'string' ? hobby : hobby?.label))
        .filter((hobby) => !isBlank(hobby))
        .slice(0, 4)
        .map((hobby) => String(hobby).trim().toLowerCase())
        .map((hobby) => HOBBY_PHRASES[hobby] || hobby)
}

/**
 * Gathers the data the bio templates use.
 * @param user - Plain user object.
 * @param now - Current date.
 * @returns The template context.
 */
function buildContext(user, now) {
    return {
        place: placeFor(user),
        month: moveMonthFor(user, now),
        habits: habitsFor(user),
        hobbies: hobbiesFor(user),
    }
}

/**
 * Habit sentence for a template.
 * @param context - Template context.
 * @returns The sentence, or '' without habits.
 */
const habitsSentence = ({ habits }) =>
    habits.length ? `${capitalize(joinList(habits))}.` : ''

/**
 * " in <place>" fragment.
 * @param context - Template context.
 * @returns The fragment, or ''.
 */
const inPlace = ({ place }) => (place ? ` in ${place}` : '')
/**
 * " by <month>" fragment.
 * @param context - Template context.
 * @returns The fragment, or ''.
 */
const byMonth = ({ month }) => (month ? ` by ${month}` : '')
/**
 * " around <month>" fragment.
 * @param context - Template context.
 * @returns The fragment, or ''.
 */
const aroundMonth = ({ month }) => (month ? ` around ${month}` : '')

/**
 * Bio templates. Each is a list of sentence builders that return '' when the data they need
 * is missing, so every template still reads naturally.
 */
const BIO_TEMPLATES = [
    [
        (c) => `Hey! I'm looking for a roommate${inPlace(c)}${byMonth(c)}.`,
        (c) => (c.hobbies.length ? `You'll usually find me into ${joinList(c.hobbies)}.` : ''),
        habitsSentence,
        () => "Say hi if you think we'd be a good fit!",
    ],
    [
        (c) => `New to PadPal and on the hunt for a place${inPlace(c)}.`,
        (c) => (c.month ? `Hoping to move${aroundMonth(c)}.` : ''),
        habitsSentence,
        (c) => (c.hobbies.length ? `Big fan of ${joinList(c.hobbies)}.` : ''),
        () => "Let's chat!",
    ],
    [
        (c) => `Looking for an easygoing, respectful roommate${inPlace(c)}.`,
        habitsSentence,
        (c) => (c.hobbies.length ? `In my free time I'm into ${joinList(c.hobbies)}.` : ''),
        (c) => (c.month ? `Ideally moving${aroundMonth(c)}.` : ''),
    ],
    [
        (c) => (c.place ? `Roommate search in ${c.place} is officially on!` : 'Roommate search is officially on!'),
        (c) => (c.month ? `I'm aiming to move${byMonth(c)}.` : ''),
        (c) => (c.hobbies.length ? `A few things I love: ${joinList(c.hobbies)}.` : ''),
        habitsSentence,
        () => 'Send me a message!',
    ],
    [
        (c) => `Hi there! I'm hoping to find a great roommate and a place to call home${inPlace(c)}.`,
        habitsSentence,
        (c) => (c.hobbies.length ? `I'm into ${joinList(c.hobbies)}, so bonus points if you are too.` : ''),
        (c) => (c.month ? `Planning to move${aroundMonth(c)}.` : ''),
    ],
    [
        (c) => `Planning a move${c.place ? ` to ${c.place}` : ''}${aroundMonth(c)} and looking for a roommate I'll actually get along with.`,
        (c) => (c.hobbies.length ? `I spend my free time on ${joinList(c.hobbies)}.` : ''),
        habitsSentence,
        () => 'Reach out if that sounds like you!',
    ],
]

/**
 * Builds a starter bio from onboarding data (KAN-164) using a random template. Never empty.
 * @param {object} user - Plain user object.
 * @param {{ random?: () => number, now?: Date, templateIndex?: number }} [options] - Randomness, clock and a fixed template for tests.
 * @returns {string} The bio.
 */
function generateDefaultBio(user = {}, options = {}) {
    const random = options.random || Math.random
    const now = options.now || new Date()
    const index =
        options.templateIndex ?? Math.floor(random() * BIO_TEMPLATES.length) % BIO_TEMPLATES.length
    const context = buildContext(user || {}, now)
    return BIO_TEMPLATES[index]
        .map((sentence) => sentence(context))
        .filter(Boolean)
        .join(' ')
}

module.exports = {
    BIO_TEMPLATES,
    generateDefaultBio,
    isBlank,
}
