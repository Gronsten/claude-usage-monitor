const vscode = require('vscode');
const { calculateResetClockTime, formatResetAt } = require('./utils');

/**
 * Create and configure the status bar item
 * @param {vscode.ExtensionContext} context
 * @returns {vscode.StatusBarItem}
 */
function createStatusBarItem(context) {
    const item = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Right,
        100
    );

    // Clicking opens the tree view; refreshing lives in the view's title bar and context menu
    item.command = 'claude-usage-view.focus';
    item.text = '$(cloud) Claude Usage';
    item.tooltip = 'Click to open Claude usage';
    item.show();

    context.subscriptions.push(item);
    return item;
}

/**
 * Update the status bar with usage data
 * @param {vscode.StatusBarItem} item
 * @param {Object} usageData - Optional Claude.ai usage data (may be null if web scraping fails)
 * @param {number} usageData.usagePercent
 * @param {string} usageData.resetTime
 * @param {Date} usageData.timestamp
 * @param {Object} activityStats - Optional activity monitor stats
 * @param {Object} sessionData - Optional session token usage data
 */
function updateStatusBar(item, usageData, activityStats = null, sessionData = null) {
    // If neither usageData nor sessionData is available, show default message
    if (!usageData && !sessionData) {
        item.text = '$(cloud) Claude Usage';
        item.tooltip = 'Click to open Claude usage';
        return;
    }

    // Calculate token percentage if session data available
    const tokenPercent = (sessionData && sessionData.tokenUsage)
        ? Math.round((sessionData.tokenUsage.current / sessionData.tokenUsage.limit) * 100)
        : null;

    // Choose icon and color based on activity level (max usage)
    let icon = '$(check)';
    let color = undefined;

    if (activityStats) {
        // Use activity level which is based on max(claudePercent, tokenPercent)
        switch (activityStats.level) {
            case 'high':
                icon = '$(error)';
                color = new vscode.ThemeColor('errorForeground');
                break;
            case 'medium':
                icon = '$(warning)';
                color = new vscode.ThemeColor('editorWarning.foreground');
                break;
            case 'low':
            default:
                icon = '$(check)';
                color = new vscode.ThemeColor('testing.iconPassed');
                break;
        }
    } else if (usageData) {
        // Fallback to Claude.ai usage if no activity stats available
        if (usageData.usagePercent >= 90) {
            icon = '$(error)';
            color = new vscode.ThemeColor('errorForeground');
        } else if (usageData.usagePercent >= 80) {
            icon = '$(warning)';
            color = new vscode.ThemeColor('editorWarning.foreground');
        } else {
            icon = '$(check)';
            color = new vscode.ThemeColor('testing.iconPassed');
        }
    } else if (tokenPercent !== null) {
        // Use token percentage for icon/color if Claude.ai data unavailable
        if (tokenPercent >= 90) {
            icon = '$(error)';
            color = new vscode.ThemeColor('errorForeground');
        } else if (tokenPercent >= 80) {
            icon = '$(warning)';
            color = new vscode.ThemeColor('editorWarning.foreground');
        } else {
            icon = '$(check)';
            color = new vscode.ThemeColor('testing.iconPassed');
        }
    }

    // Build status bar text - show what's available
    let statusText = icon;
    const statusParts = [];

    if (usageData) {
        statusParts.push(`Claude: ${usageData.usagePercent}%`);
    }

    if (tokenPercent !== null) {
        statusParts.push(`Tokens: ~${tokenPercent}%`);
    }

    statusText += ' ' + statusParts.join(' | ');

    item.text = statusText;
    item.color = color;

    // Build a rich hover modelled on the Copilot status panel: title, one block per usage window
    // (label + right-aligned reset, large percent with a small "used", flat bar), pace with the
    // projection right-aligned, then a footer with a Refresh link. Blocks are separated by
    // dividers. Two-column rows are small full-width HTML tables (VS Code allows table, width,
    // align and colspan in hovers); everything else stays as plain paragraphs, which keeps the
    // vertical spacing tighter than table rows.
    const blocks = [];

    if (usageData) {
        // Session (5-hour window)
        const resetClockTime = formatResetAt(usageData.resetsAt) || calculateResetClockTime(usageData.resetTime);
        blocks.push(usageBlock('Session', usageData.usagePercent,
            `Resets in ${usageData.resetTime} (${resetClockTime})`));

        // Week (7-day window). Hidden when the API gave no weekly value.
        if (usageData.usagePercentWeek !== null && usageData.usagePercentWeek !== undefined) {
            const weekReset = formatResetAt(usageData.resetsAtWeek, true);
            const weekResetText = usageData.resetTimeWeek
                ? `Resets in ${usageData.resetTimeWeek}${weekReset ? ` (${weekReset})` : ''}`
                : '';
            blocks.push(usageBlock('Week', usageData.usagePercentWeek, weekResetText));
        }
    } else {
        blocks.push(`**Claude.ai usage unavailable**\n\n${muted('Web scraping failed - check your connection.')}`);
    }

    // Deprecated Claude Code token estimate, shown only when enabled
    if (sessionData && sessionData.tokenUsage) {
        blocks.push(usageBlock('Session tokens', tokenPercent,
            `~${sessionData.tokenUsage.current.toLocaleString()} / ${sessionData.tokenUsage.limit.toLocaleString()}`));
    }

    // Usage pace: level on the left (icon matches the status bar), projection on the right
    if (activityStats) {
        const levelLabel = activityStats.level.charAt(0).toUpperCase() + activityStats.level.slice(1);
        const paceIcon = { high: 'error', medium: 'warning' }[activityStats.level] || 'check';
        blocks.push(row(`<strong>Usage Pace</strong>&nbsp; ${codicon(paceIcon)} ${levelLabel}`,
            muted(paceSummary(activityStats))));
    }

    // Footer: last update and version on the left, Refresh link on the right
    const version = require('../package.json').version;
    const updated = usageData && usageData.timestamp
        ? `Updated ${usageData.timestamp.toLocaleTimeString()} · `
        : '';
    blocks.push(row(muted(`${updated}v${version}`),
        `<a href="command:claude-usage.fetchNow">${codicon('refresh')} Refresh</a>`));

    const body = `### $(cloud) Claude Usage\n\n${blocks.join('\n\n---\n\n')}`;
    const markdown = new vscode.MarkdownString(body, true);              // true: render $(icons)
    markdown.supportHtml = true;                                         // tables, styled spans
    markdown.isTrusted = { enabledCommands: ['claude-usage.fetchNow'] }; // allow the Refresh link
    item.tooltip = markdown;
}

// Hover colours. Literal hex values: these rendered reliably, while theme variables
// (var(--vscode-...)) lost the bar colours. Tuned for dark themes.
const BAR_FILL = '#3794ff';
const BAR_TRACK = '#3c3c3c';
const MUTED_TEXT = '#9d9d9d';

/** Secondary (grey) text such as reset times. */
function muted(text) {
    return `<span style="color:${MUTED_TEXT};">${text}</span>`;
}

/** A codicon, e.g. codicon('refresh'). */
function codicon(name) {
    return `<span class="codicon codicon-${name}"></span>`;
}

/**
 * A full-width two-column row: left text, right text aligned to the hover's right edge.
 * Kept on one line: a blank line inside an HTML block would end it.
 */
function row(left, right) {
    return `<table width="100%"><tr><td>${left}</td><td align="right">${right || '&nbsp;'}</td></tr></table>`;
}

/**
 * A flat two-colour progress bar: runs of non-breaking spaces with a background colour.
 * The width (in spaces) also sets how wide the hover is, since hovers size to their content.
 * @param {number} percent - 0-100 (values outside are clamped)
 * @param {number} width - number of space cells
 * @returns {string}
 */
function progressBar(percent, width = 90) {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    const filled = Math.round((clamped / 100) * width);
    const cells = (n, colour) => (n > 0
        ? `<span style="background-color:${colour};">${'&nbsp;'.repeat(n)}</span>`
        : '');
    return cells(filled, BAR_FILL) + cells(width - filled, BAR_TRACK);
}

/**
 * One usage section: label with the reset time right-aligned, the large percent with a small
 * regular-weight "used" beside it, then the bar. "used" sits in its own cell because text
 * inside the <h2> would inherit its bold weight.
 */
function usageBlock(label, percent, detail) {
    return [
        row(`<strong>${label}</strong>`, detail ? muted(detail) : ''),
        `<table><tr><td><h2>${percent}%</h2></td><td><small>used</small></td></tr></table>`,
        progressBar(percent)
    ].join('\n\n');
}

/**
 * Short projection text for the right side of the Usage Pace row.
 * @param {Object} stats - ActivityMonitor.getStats() result
 * @returns {string}
 */
function paceSummary(stats) {
    if (stats.tooEarly) {
        return 'Too early to project';
    }
    if (stats.projectedPercent === null || stats.projectedPercent === undefined) {
        return stats.level === 'high' ? 'Limit reached' : 'Pace unavailable';
    }
    let text = `Projected ${stats.projectedPercent}% by reset`;
    if (stats.level === 'high' && stats.minutesToLimit !== null && stats.minutesToLimit !== undefined) {
        const h = Math.floor(stats.minutesToLimit / 60);
        const m = stats.minutesToLimit % 60;
        text = `Projected ${stats.projectedPercent}% · limit in ~${h > 0 ? h + 'h ' : ''}${m}m`;
    }
    return text;
}

module.exports = {
    createStatusBarItem,
    updateStatusBar
};
