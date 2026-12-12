const fs = require('fs').promises;
const path = require('path');
const os = require('os');

/**
 * Manages historical usage data for sparkline visualization
 * Stores usage data points with timestamps in OS temp directory
 */
class UsageHistory {
    constructor(historyFilePath) {
        // Store in OS temp directory alongside session-data.json
        this.historyFilePath = historyFilePath || path.join(os.tmpdir(), 'claude-usage-history.json');
        this.fullResolutionMs = 8 * 60 * 60 * 1000;    // Keep every point for the last 8 hours
        this.retentionMs = 8 * 24 * 60 * 60 * 1000;    // Keep thinned history for 8 days (covers a 7-day window)
    }

    /**
     * Drop points older than the retention period and thin older ones to one per hour,
     * so a week of history stays small (~270 points) however often the data refreshes.
     * @param {Array} points - Data points, oldest first
     * @param {number} now - Current time in ms
     * @returns {Array}
     */
    prunePoints(points, now = Date.now()) {
        const hourSeen = new Set();
        return points.filter(point => {
            const age = now - Date.parse(point.timestamp);
            if (!(age <= this.retentionMs)) return false;        // too old (or unparseable)
            if (age <= this.fullResolutionMs) return true;       // recent: keep everything
            const hour = Math.floor(Date.parse(point.timestamp) / 3600000);
            if (hourSeen.has(hour)) return false;
            hourSeen.add(hour);
            return true;
        });
    }

    /**
     * Load existing history data from file
     * @returns {Promise<Object>}
     */
    async loadData() {
        try {
            const content = await fs.readFile(this.historyFilePath, 'utf8');
            return JSON.parse(content);
        } catch (error) {
            // File doesn't exist or is invalid, return empty structure
            return {
                dataPoints: [],
                lastUpdated: null
            };
        }
    }

    /**
     * Save history data to file
     * @param {Object} data
     */
    async saveData(data) {
        await fs.writeFile(this.historyFilePath, JSON.stringify(data, null, 2), 'utf8');
    }

    /**
     * Add a new data point to history
     * @param {number} fiveHourUsage - 5-hour (session) usage percentage
     * @param {number|null} weekUsage - Weekly usage percentage, or null if unavailable
     */
    async addDataPoint(fiveHourUsage, weekUsage = null) {
        const data = await this.loadData();

        const dataPoint = {
            timestamp: new Date().toISOString(),
            fiveHour: fiveHourUsage,
            week: weekUsage
        };

        // Add new data point, then prune/thin old ones
        data.dataPoints.push(dataPoint);
        data.dataPoints = this.prunePoints(data.dataPoints);

        data.lastUpdated = dataPoint.timestamp;

        await this.saveData(data);
        return dataPoint;
    }

    /**
     * Get recent data points for visualization
     * @param {number} count - Number of recent data points to retrieve
     * @returns {Promise<Array>}
     */
    async getRecentDataPoints(count = 8) {
        const data = await this.loadData();

        if (data.dataPoints.length === 0) {
            return [];
        }

        // Return the last N data points
        return data.dataPoints.slice(-count);
    }

    /**
     * Generate Braille sparkline from data points (two-line cohesive graph)
     * @param {Array<number>} values - Array of numeric values (0-100)
     * @returns {Object} Object with topLine and bottomLine strings
     */
    generateBrailleSparkline(values) {
        if (!values || values.length === 0) {
            const emptyLength = 24;
            return {
                topLine: '⠀'.repeat(emptyLength),
                bottomLine: '⠀'.repeat(emptyLength)
            };
        }

        // Braille vertical bar patterns (each represents height 0-8 in that line)
        // Bottom line (dots 1-8): bottom half of graph (0-50%)
        const bottomPatterns = ['⠀', '⠁', '⠃', '⠇', '⡇', '⡗', '⡷', '⡿', '⣿'];

        // Top line (dots 1-8): top half of graph (50-100%)
        const topPatterns = ['⠀', '⢀', '⢠', '⢰', '⢸', '⣀', '⣠', '⣰', '⣸'];

        const topLine = [];
        const bottomLine = [];

        values.forEach(value => {
            // Clamp value to 0-100
            const clampedValue = Math.max(0, Math.min(100, value));

            // Map to 0-16 range (8 levels in each line)
            const totalHeight = (clampedValue / 100) * 16;

            if (totalHeight <= 8) {
                // Only bottom line shows (0-50%)
                const bottomIndex = Math.floor(totalHeight);
                topLine.push('⠀');  // Empty
                bottomLine.push(bottomPatterns[bottomIndex]);
            } else {
                // Both lines show (50-100%)
                bottomLine.push('⣿');  // Full bottom
                const topHeight = totalHeight - 8;
                const topIndex = Math.floor(topHeight);
                topLine.push(topPatterns[topIndex]);
            }
        });

        return {
            topLine: topLine.join(''),
            bottomLine: bottomLine.join('')
        };
    }

    /**
     * Generate ASCII sparkline from data points (legacy single-line)
     * @param {Array<number>} values - Array of numeric values (0-100)
     * @returns {string} ASCII sparkline
     */
    generateSparkline(values) {
        if (!values || values.length === 0) {
            return '▁▁▁▁▁▁▁▁'; // Empty sparkline
        }

        // Sparkline characters from lowest to highest
        const chars = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

        // Normalize values to 0-7 range for indexing chars
        const min = Math.min(...values);
        const max = Math.max(...values);
        const range = max - min;

        if (range === 0) {
            // All values are the same
            const index = Math.min(Math.floor(values[0] / 12.5), 7);
            return chars[index].repeat(values.length);
        }

        // Map each value to a sparkline character
        return values.map(value => {
            const normalized = (value - min) / range; // 0 to 1
            const index = Math.min(Math.floor(normalized * 7.99), 7); // 0 to 7
            return chars[index];
        }).join('');
    }

    /**
     * Get sparkline for 5-hour usage history showing actual usage activity
     * @param {number} count - Number of sparkline characters to generate
     * @param {number} aggregateSize - Number of data points to average per character (default 2 for 10-min intervals)
     * @param {boolean} useBraille - Use two-line Braille sparkline (default true)
     * @returns {Promise<string|Object>} String for single-line, Object with topLine/bottomLine for Braille
     */
    async getFiveHourSparkline(count = 24, aggregateSize = 2, useBraille = true) {
        const totalPointsNeeded = count * aggregateSize;
        const dataPoints = await this.getRecentDataPoints(totalPointsNeeded);

        if (dataPoints.length === 0) {
            if (useBraille) {
                return {
                    topLine: '⠀'.repeat(count),
                    bottomLine: '⠀'.repeat(count)
                };
            }
            return '▁'.repeat(count); // Not enough data yet
        }

        // Calculate deltas (change in usage between consecutive points)
        // This shows actual activity rather than cumulative percentage
        const deltas = [];
        for (let i = 1; i < dataPoints.length; i++) {
            const delta = dataPoints[i].fiveHour - dataPoints[i - 1].fiveHour;
            deltas.push(Math.max(0, delta)); // Only show positive deltas (actual usage)
        }

        // Aggregate deltas by summing pairs (or groups) to get usage per time period
        const aggregatedValues = [];
        for (let i = 0; i < deltas.length; i += aggregateSize) {
            const chunk = deltas.slice(i, i + aggregateSize);
            const sum = chunk.reduce((total, delta) => total + delta, 0);
            aggregatedValues.push(sum);
        }

        // Normalize to 0-100 range for display
        const maxDelta = Math.max(...aggregatedValues, 1); // Avoid divide by zero
        const normalizedValues = aggregatedValues.map(v => (v / maxDelta) * 100);

        if (useBraille) {
            return this.generateBrailleSparkline(normalizedValues);
        }
        return this.generateSparkline(normalizedValues);
    }

    /**
     * Weekly usage activity per time slice over the last 7 days, newest on the right.
     * Same style as the 5-hour graph: the height of a slice is how much usage ROSE in it
     * (not the cumulative percentage), scaled to the busiest slice, drawn as block characters.
     * Slices with no activity (or no history yet) draw as the lowest block.
     * @param {number} count - Number of characters across the window (28 = 6 hours each)
     * @param {number} windowMs - Window length (default 7 days)
     * @returns {Promise<string>}
     */
    async getWeekSparkline(count = 28, windowMs = 7 * 24 * 60 * 60 * 1000) {
        const data = await this.loadData();
        const activity = UsageHistory.bucketActivity(data.dataPoints, 'week', Date.now(), windowMs, count);
        const max = Math.max(...activity, 0);
        // Scale to 0-100 against the busiest slice; an all-quiet window stays flat at the lowest block
        const normalized = activity.map(v => (max > 0 ? (v / max) * 100 : 0));
        return this.generateSparkline(normalized);
    }

    /**
     * Pure bucketing step of getWeekSparkline (separate so it can be unit-tested): sum the
     * positive rises in a series between consecutive readings, attributed to the time slice
     * of the later reading. A drop (the window reset) counts as no activity.
     * @param {Array} points - History data points, oldest first
     * @param {'fiveHour'|'week'} field - Which series to read
     * @param {number} now - End of the window in ms
     * @param {number} windowMs - Window length in ms
     * @param {number} count - Number of slices
     * @returns {number[]} Usage rise per slice, oldest first
     */
    static bucketActivity(points, field, now, windowMs, count) {
        const start = now - windowMs;
        const sliceMs = windowMs / count;
        const activity = new Array(count).fill(0);
        let previous = null;

        for (const point of points) {
            const time = Date.parse(point.timestamp);
            const value = point[field];
            if (typeof value !== 'number' || Number.isNaN(time)) continue;
            if (previous !== null && time >= start && time <= now) {
                const index = Math.min(count - 1, Math.floor((time - start) / sliceMs));
                activity[index] += Math.max(0, value - previous);
            }
            previous = value;
        }
        return activity;
    }

    /**
     * Clear all historical data
     */
    async clearHistory() {
        await this.saveData({
            dataPoints: [],
            lastUpdated: null
        });
    }
}

module.exports = { UsageHistory };
