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

function isBlank(value) {
    return value == null || String(value).trim() === ''
}

function placeFor(user) {
    if (!isBlank(user.neighborhood)) return String(user.neighborhood).trim()
    const city = Array.isArray(user.city) ? user.city.find((c) => !isBlank(c)) : user.city
    if (isBlank(city)) return ''
    return String(city).split(',')[0].trim()
}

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

function joinList(items) {
    if (items.length <= 1) return items.join('')
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function capitalize(text) {
    return text ? text[0].toUpperCase() + text.slice(1) : text
}

function habitsFor(user) {
    return [
        CLEANLINESS_HABITS[user.cleanlinessPreferences],
        PET_HABITS[user.petPreferences],
        SMOKER_HABITS[user.smokerPreferences],
        GUEST_HABITS[user.guestPreferences],
    ].filter(Boolean)
}

function hobbiesFor(user) {
    if (!Array.isArray(user.hobbies)) return []
    return user.hobbies
        .map((hobby) => (typeof hobby === 'string' ? hobby : hobby?.label))
        .filter((hobby) => !isBlank(hobby))
        .slice(0, 4)
        .map((hobby) => String(hobby).trim().toLowerCase())
        .map((hobby) => HOBBY_PHRASES[hobby] || hobby)
}

function buildContext(user, now) {
    return {
        place: placeFor(user),
        month: moveMonthFor(user, now),
        habits: habitsFor(user),
        hobbies: hobbiesFor(user),
    }
}

const habitsSentence = ({ habits }) =>
    habits.length ? `${capitalize(joinList(habits))}.` : ''

const inPlace = ({ place }) => (place ? ` in ${place}` : '')
const byMonth = ({ month }) => (month ? ` by ${month}` : '')
const aroundMonth = ({ month }) => (month ? ` around ${month}` : '')

/**
 * Each template is a list of sentence builders. A builder returns '' when the
 * data it needs is missing, so every template still reads naturally.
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
 * Starter bio built from onboarding data (KAN-164). Never empty.
 * @param {object} user - plain user object
 * @param {{ random?: () => number, now?: Date, templateIndex?: number }} [options]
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
