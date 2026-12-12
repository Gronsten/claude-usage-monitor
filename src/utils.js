/**
 * Utility functions shared across the extension
 */

/**
 * Parse a relative reset time like "2h 30m", "45m" or "1d 4h" into minutes.
 * @param {string} resetTime
 * @returns {number|null} Minutes, or null if unparseable (e.g. "Unknown")
 */
function parseResetMinutes(resetTime) {
    if (!resetTime) return null;
    const days = resetTime.match(/(\d+)\s*d/);
    const hours = resetTime.match(/(\d+)\s*h/);
    const minutes = resetTime.match(/(\d+)\s*m/);
    if (!days && !hours && !minutes) return null;
    return (days ? parseInt(days[1]) * 1440 : 0) +
        (hours ? parseInt(hours[1]) * 60 : 0) +
        (minutes ? parseInt(minutes[1]) : 0);
}

/**
 * Calculate the actual clock time when reset will occur
 * @param {string} resetTime - Relative time like "2h 30m" or "45m"
 * @returns {string} Clock time in 24-hour format like "14:30"
 */
function calculateResetClockTime(resetTime) {
    try {
        const totalMinutes = parseResetMinutes(resetTime) || 0;

        // Calculate future time
        const now = new Date();
        const resetDate = new Date(now.getTime() + totalMinutes * 60 * 1000);

        // Format as 24-hour time
        const hour = resetDate.getHours().toString().padStart(2, '0');
        const minute = resetDate.getMinutes().toString().padStart(2, '0');

        return `${hour}:${minute}`;
    } catch (error) {
        return '??:??';
    }
}

/**
 * Format an exact reset timestamp as local 24-hour clock time, optionally with the weekday.
 * @param {string|null} iso - ISO 8601 reset timestamp
 * @param {boolean} withDay - Include the short weekday (for the weekly reset), e.g. "Sat 04:00"
 * @returns {string|null} Formatted time, or null if the timestamp is missing/invalid
 */
function formatResetAt(iso, withDay = false) {
    const parsed = iso ? new Date(iso) : null;
    if (!parsed || Number.isNaN(parsed.getTime())) return null;
    // The API reports resets a hair before the boundary (e.g. 03:19:59.5 for "10:20 PM"),
    // so round to the nearest minute to match what Claude's own usage page shows.
    const date = new Date(Math.round(parsed.getTime() / 60000) * 60000);
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    return withDay ? `${date.toLocaleDateString('en-US', { weekday: 'short' })} ${time}` : time;
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * Turn the modal's reset wording into a Date (local time). Handles:
 *   "at 10:20 PM"           -> the next 10:20 PM
 *   "Saturday 4:00 AM"      -> the next Saturday at 4:00 AM
 *   "in 2 hr 5 min" / "in 2h 30m" (older layout) -> relative to now
 * @param {string} phrase - Text after "Resets"
 * @param {Date} now
 * @returns {Date|null}
 */
function parseResetPhrase(phrase, now = new Date()) {
    const text = phrase.trim();

    const relative = text.match(/^in\s+(.+)$/i);
    if (relative) {
        const minutes = parseResetMinutes(relative[1]);
        return minutes === null ? null : new Date(now.getTime() + minutes * 60000);
    }

    const clock = text.match(/^(?:at\s+)?(?:(sun|mon|tue|wed|thu|fri|sat)\w*,?\s+)?(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (!clock) return null;

    let hours = parseInt(clock[2], 10) % 12;
    if (clock[4].toUpperCase() === 'PM') hours += 12;
    const date = new Date(now);
    date.setHours(hours, parseInt(clock[3], 10), 0, 0);

    if (clock[1]) {
        // Next occurrence of that weekday (today only if the time is still ahead)
        const target = WEEKDAYS.indexOf(clock[1].toLowerCase());
        let ahead = (target - date.getDay() + 7) % 7;
        if (ahead === 0 && date <= now) ahead = 7;
        date.setDate(date.getDate() + ahead);
    } else if (date <= now) {
        date.setDate(date.getDate() + 1); // time-only: it already passed today, so it is tomorrow
    }
    return date;
}

/**
 * Read the usage modal's text: the "Current session" and "This week" sections, each with a
 * percentage and a "Resets ..." line. Falls back to the older "N% used / Resets in ..." layout.
 * Used only when the usage API call is unavailable.
 * @param {string} bodyText - document.body.innerText of the usage page
 * @param {Date} now
 * @returns {{session: {percent: number, resetsAt: Date|null}|null,
 *            week: {percent: number, resetsAt: Date|null}|null}}
 */
function parseUsageModalText(bodyText, now = new Date()) {
    const text = bodyText || '';

    // The text between a section heading and the next heading (or a sane maximum)
    const sectionAfter = (heading, stop) => {
        const start = text.search(heading);
        if (start < 0) return null;
        const rest = text.slice(start).replace(heading, '');
        const end = rest.search(stop);
        return end >= 0 ? rest.slice(0, end) : rest.slice(0, 400);
    };

    const readSection = (section) => {
        if (!section) return null;
        const percent = section.match(/(\d+(?:\.\d+)?)\s*%/);
        if (!percent) return null;
        const reset = section.match(/Resets?\s+([^\n]+)/i);
        return {
            percent: parseFloat(percent[1]),
            resetsAt: reset ? parseResetPhrase(reset[1], now) : null
        };
    };

    const session = readSection(sectionAfter(/Current session/i, /This week/i));
    const week = readSection(sectionAfter(/This week/i, /Limit resets|Usage credits|Extra usage/i));
    if (session || week) {
        return { session, week };
    }

    // Older layout: "45% used" with "Resets in 2h 30m"
    const used = text.match(/(\d+)%\s*used/i);
    const reset = text.match(/Resets?\s+in\s+([^\n]+)/i);
    return {
        session: used ? {
            percent: parseInt(used[1], 10),
            resetsAt: reset ? parseResetPhrase(`in ${reset[1]}`, now) : null
        } : null,
        week: null
    };
}

module.exports = {
    parseResetMinutes,
    calculateResetClockTime,
    formatResetAt,
    parseResetPhrase,
    parseUsageModalText
};
