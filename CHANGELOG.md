# Change Log

All notable changes to the "claude-usage-monitor" extension will be documented in this file.

## [2.9.0] - 2026-12-12

### Added
- **Weekly usage**: the "This week" (7-day) usage and its reset time, read from the usage API's
  `seven_day` field or, as a fallback, from the usage modal text. Shown in the tooltip and the
  tree view; hidden when Claude.ai reports no weekly value (instead of showing a false 0%).
- **Weekly activity graph** in the tree view, in the same style as the session graph: 28 slices
  over 7 days, each showing how much usage was added in that slice, scaled to the busiest slice.
  Usage history is now kept (thinned to hourly) for up to 8 days to feed it.
- **Refresh in the Claude Usage panel**: a refresh button in the panel title bar and a
  "Fetch Claude Usage Now" entry in the right-click menu of its rows.
- **Refresh link in the tooltip**.

### Changed
- **Clicking the status bar item opens the Claude Usage panel** instead of refreshing.
- **Redesigned tooltip**, laid out like the Copilot status panel: Session and Week blocks with a
  large percentage, a flat two-colour progress bar and the reset time right-aligned; Usage Pace
  with the projection ("Projected 38% by reset") right-aligned; a footer with the update time,
  version and Refresh link; thin dividers between sections.
- Reset clock times in the tree view now come from the exact reset timestamp, matching the tooltip.

## [2.8.1] - 2026-11-12

### Changed
- **Smaller package**: the `.vsix` no longer ships `dist/extension.js.map`. It is a debugging aid
  (written only by `npm run build`), and the one that was being packaged was stale. `.vscodeignore`
  now re-includes only `dist/extension.js` instead of `dist/**`. Package size 1.55 MB to 1.17 MB.

### Documentation
- Refreshed the README screenshots and demo GIF for the current UI (Usage Pace tooltip, new
  settings, the Claude Usage panel). The previous images dated from v2.3.x. This release exists so
  the marketplace listing, which is built from the packaged README, shows them.
- Demo GIF optimised from an 11 MB recording to about 0.55 MB, with the section where the cursor
  searches for the panel trimmed out.
- README captions updated; project docs gained a "Documentation images" capture guide.

No code changes.

## [2.8.0] - 2026-11-12

### Added
- **`Claude: Clear Saved Login Session` command (#28)**: resets a stuck login (expired session,
  repeated Cloudflare challenges, corrupted profile). After a confirmation prompt it closes the
  background browser (including one this window only connected to, or one left over from an earlier
  session), deletes `~/.claude-browser-session/`, forgets cached request state and clears the
  displayed usage. The next fetch opens a visible browser for a fresh login.
  Any browser still using the session folder (for example one started by an older version, which
  cannot be reached over the debugging port) is stopped first, because it would otherwise keep the
  folder locked (`EPERM` on Windows).

### Changed
- **Dynamic debugging port (#27)**: the background browser no longer uses the fixed port 9222. Chrome
  picks a free port (`--remote-debugging-port=0`) and records it, with a per-run browser id, in
  `~/.claude-browser-session/DevToolsActivePort`. The extension reconnects to its own browser by
  reading that file, so a Chrome you started with `--remote-debugging-port=9222` is never adopted or
  driven, a busy 9222 no longer blocks launching, and reconnecting after an extension-host restart
  still works.

### Documentation
- README command list and troubleshooting entry for a stuck login; ARCHITECTURE updated for the
  dynamic port and `clearSession()`.

## [2.7.1] - 2026-11-09

### Fixed
- **"Web scrape failed: Attempted to use detached Frame" (#24)**: closing the background browser
  window or tab left the extension holding a dead page, so every refresh failed until VS Code was
  restarted. The scraper now verifies the browser and tab are alive before each fetch, reopens a
  tab or relaunches the browser if not, and retries once on stale-browser errors.
- The scraper no longer adopts an arbitrary existing tab (`pages[0]`) in a browser it connects to;
  it reuses a claude.ai tab or opens its own.

### Documentation
- README troubleshooting entry for the detached-frame warning.
- Publishing docs: `VSCE_PAT` environment-variable authentication, publishing the released
  `.vsix`, and the npm-mirror caveat for installing vsce.

## [2.7.0] - 2026-11-09

### Added
- **Cloudflare challenge handling**: when claude.ai shows a "verify you are human" check,
  the extension now detects it, relaunches the background browser visibly, notifies you,
  waits (up to 5 minutes) for you to complete it, then returns to headless mode.
  Auto-refresh stays quiet while verification is pending.

### Changed
- **Usage level is now "Usage Pace" (Low/Medium/High)** instead of absolute percent. It compares
  usage with time elapsed in the 5-hour window and projects usage at reset: Low under 70%,
  Medium 70-100%, High over 100% (tooltip shows time until the limit). Status bar and tree
  icons follow it. Too early in the window (<15 min) shows Low; without a reset time it falls
  back to absolute thresholds. Token usage no longer factors in.

### Fixed
- Navigation no longer hangs on `networkidle2` (claude.ai never goes idle); it waits for
  `domcontentloaded` and retries on `net::ERR_ABORTED`.
- User agent now matches the real browser version instead of a hardcoded Chrome 121.
- Misleading "check your internet connection" error replaced with the actual cause.
- Usage-modal render wait raised from 10 to 20 seconds.

## [2.6.0] - 2026-11-09

### Fixed
- **Usage scrape failing ("Web scraping failed")**: Claude.ai moved the usage view from
  `/settings/usage` to a settings modal at `https://claude.ai/new#settings/usage`.
  The scraper now uses the new URL and forces a full page load on each fetch
  (hash-only navigation does not reload, so no usage API call fired).
- HTML fallback now waits up to 10 seconds for the modal to render and logs a page-text
  sample when no percentage is found.

### Added
- `claudeUsage.usageUrl` setting: override the scraped URL if Claude.ai moves it again.

### Deprecated
- **Conversation token tracking** is now off by default (`claudeUsage.showTokenUsage`: `false`).
  Claude Code manages and compacts its own context. The code is retained; set the setting
  to `true` to re-enable (no reload needed).

## [2.5.2] - 2025-11-29

### Changed
- **Documentation Cleanup**: Removed all references to deprecated 7-day usage tracking
  - Updated README.md to reflect current 5-hour tracking only
  - Updated ARCHITECTURE.md with deprecation notes for `seven_day` API field
  - Updated CLAUDE.md to remove weekly usage mentions
  - Cleaned up historical CHANGELOG.md entries to focus on 5-hour metrics
  - Added code comments in scraper.js explaining API deprecation
  - No functional changes - extension continues to work with 5-hour tracking only

### Technical Notes
- The `seven_day` field from Claude.ai API was deprecated and now returns 0
- Code maintains backward compatibility for old API responses
- All user-facing documentation updated to reflect current API behavior

## [2.5.1] - 2025-11-25

### Added
- **Demo GIF**: Added demo.gif to showcase extension features in README and marketplace listing
  - Displays automatic usage fetching, status bar updates, and detailed usage breakdowns
  - Visible in VSCode extension details pane, GitHub repository, and marketplace website

### Changed
- Removed placeholder README.md files from assets and screenshots folders

## [2.5.0] - 2025-11-24

### Added
- **esbuild Bundling**: Extension is now bundled using esbuild for improved performance
  - Significantly reduced package size by bundling all dependencies
  - Faster extension loading and activation
  - Production builds are minified for optimal performance
  - Added build scripts: `npm run build`, `npm run watch`, `npm run package`

### Changed
- Main entry point changed from `./extension.js` to `./dist/extension.js` (bundled output)
- Updated `.vscodeignore` to exclude source files and include only bundled output
- Added Development section to README with build instructions and project structure

## [2.4.0] - 2025-11-20

### Added
- **Activity Sparkline Graph**: Added 16-character sparkline showing usage activity over last 48 minutes
  - Displays actual usage deltas (changes between data points) rather than cumulative percentages
  - Shows when you're actively using Claude with visual intensity bars
  - Positioned at top of tree view for quick visibility
  - Uses 3-point aggregation for smooth activity visualization
  - Automatically updates as new data is collected

### Changed
- **Tree View Icon Thresholds**: Aligned tree view usage icons with status bar thresholds
  - Critical (red): >= 80% (was >= 90%)
  - Warning (yellow): >= 50% (was >= 80%)
  - Info (blue): >= 25% (new tier)
  - Normal (green): < 25% (was < 80%)
  - Session usage and token usage both use same 4-tier system as status bar
  - Info icon now uses `editorInfo.foreground` theme color for consistency

### Improved
- **Historical Data Storage**: Increased from 48 to 96 data points (4 hours to 8 hours)
- **Data Retention**: Better preservation of historical data across extension reloads

## [2.3.9] - 2025-11-17

### Added
- **GitHub Sponsors Integration**: Added sponsor support across the extension
  - Added `.github/FUNDING.yml` for automatic sponsor button on GitHub repo
  - Added sponsor badge to README (social style badge at top)
  - Added `sponsor` field to package.json for VS Code Marketplace sponsor button

### Documentation
- **README Visual Enhancements**: Improved README presentation with modern features
  - Added colorful GitHub alert callouts (TIP and NOTE boxes)
  - TIP box highlights v2.3.8 screenshots feature
  - NOTE box explains dual monitoring capability (web + Claude Code)
  - Added Demo section with placeholder for future demo.gif
  - Created `assets/` directory with instructions for demo GIF creation
  - Enhanced visibility of key features and extension capabilities

## [2.3.8] - 2025-11-14

### Added
- **Screenshots**: Added visual documentation to README and Marketplace listing
  - Status bar integration screenshot showing dual usage display
  - Detailed tooltip screenshot with usage information
  - Tree view panel screenshot with comprehensive metrics
  - Configuration settings screenshot
  - New `screenshots/` directory with all marketing images
  - Enhanced README with Screenshots section for better user onboarding

## [2.3.7] - 2025-11-14

### Documentation
- **Enhanced Description**: Updated extension description to highlight dual monitoring capabilities
  - Short description now explicitly mentions both web usage and Claude Code token consumption
  - README opening paragraph enhanced to explain intelligent session tracking
  - Clarified that token tracking automatically detects usage from active conversation, even when multiple conversations are open
  - Improved visibility of real-time tracking capabilities

## [2.3.5] - 2025-11-03

### Improved
- **Enhanced Auto-Refresh Configuration**: Added validation and range constraints to refresh interval setting
  - Enforced 1-60 minute valid range with JSON schema constraints (`minimum` and `maximum`)
  - Added runtime validation to clamp values within valid range
  - Updated setting description to clearly indicate valid range
  - Prevents invalid configuration values from breaking the extension

### Changed
- Updated README.md to reflect accurate configuration defaults and valid ranges
- Cleaned up documentation references to removed activity-based refresh feature
- Improved configuration examples with clearer guidance

## [2.3.0] - 2025-10-24

### Added
- **Automatic Claude Code Token Tracking** 📊: Real-time monitoring of Claude Code session usage
  - Monitors `~/.claude/projects/*.jsonl` files for token usage data
  - File watcher detects changes instantly when you use Claude Code
  - 30-second polling backup ensures reliability
  - Tracks input, output, cache read, and cache creation tokens
  - Shows current session usage (last hour) in status bar tooltip
  - Detailed breakdown in "Claude Usage - Token Monitor" output channel
- **ASCII Sparkline Graphs** ✨: Visual usage trends in tree view
  - Last 8 data points displayed as sparkline (e.g., "▁▂▃▅▆▇█▇")
  - Sparkline for 5-hour usage trends
  - Stored in `claude-usage-history.json` for persistence
  - Updates every 5 minutes with new data points
  - Maximum 24 data points retained (2 hours of history)
- **Usage History Tracking**: New UsageHistory class for historical data management
  - Stores usage snapshots with timestamps
  - Generates sparklines using block character visualization
  - Normalizes values for accurate trend display
  - Automatic cleanup of old data points

### Changed
- Replaced experimental console interception with proven JSONL file monitoring
- Removed proposed API usage that caused activation failures
- Enhanced diagnostic logging to "Claude Usage - Token Monitor" output channel
- Token monitoring now fully automatic - no manual updates needed

### Technical Details
- New file: `src/claudeDataLoader.js` - Handles JSONL parsing and data aggregation
- New file: `src/usageHistory.js` - Manages historical usage data and sparklines
- Enhanced `extension.js` with `setupTokenMonitoring()` and `updateTokensFromJsonl()`
- File watcher uses `vscode.workspace.createFileSystemWatcher()` for real-time updates
- JSONL parser supports deduplication by message ID + request ID
- Compatible with both `~/.claude/projects` and `~/.config/claude/projects` paths

### Performance
- **Real-time Updates**: Instant token tracking as you use Claude Code
- **Minimal I/O**: 1-minute caching and efficient file watching
- **Lightweight**: JSONL parsing with native Node.js streams
- **Reliable**: Dual monitoring (file watcher + polling) ensures no missed updates

## [2.2.0] - 2025-10-24

### Added
- **Direct API Access** 🚀: Extension now uses Claude.ai's internal API for faster, more reliable data retrieval
  - Request interception captures `/api/organizations/{id}/usage` endpoint automatically
  - Direct fetch API calls within page context for proper authentication
  - 2-3x faster than HTML scraping method
  - More reliable (JSON parsing vs regex on changing HTML)
  - Better data quality with structured API responses
- **Enhanced Usage Tracking**: Improved 5-hour usage metrics display
  - Tree view shows "Usage (5-hour)" with detailed breakdown
  - Reset time displayed in human-readable format
  - Color-coded indicators based on usage levels
- **Enhanced Reset Time Calculation**: Human-readable reset times from ISO timestamps
  - Examples: "2h 30m", "1d 4h", "45m"
  - More accurate than previous HTML parsing method

### Changed
- **Intelligent Fallback**: Gracefully falls back to HTML scraping if API access fails
  - Maintains backward compatibility
  - Logs method used (API vs HTML) for debugging
  - No user intervention required
- **Request Interception**: Puppeteer now intercepts requests to capture API endpoints
  - Enabled on both new browser launches and existing browser connections
  - Automatic capture on first page load
  - Cached for subsequent usage fetches

### Technical Details
- New methods: `setupRequestInterception()`, `processApiResponse()`, `calculateResetTime()`
- Enhanced `fetchUsageData()` with API-first approach
- Updated data provider for improved usage metrics
- Raw API response stored in `usageData.rawData` for future enhancements

### Performance
- **Faster**: 2-3x reduction in data fetch time
- **More Reliable**: No more breakage when Claude.ai updates their HTML
- **Future-Proof**: API endpoints are more stable than UI layouts

## [2.1.0] - 2025-10-22

### Changed
- **Session Data Location**: Moved session-data.json to OS temp directory
  - **Windows**: `C:\Users\username\AppData\Local\Temp\claude-session-data.json`
  - **Mac/Linux**: `/tmp/claude-session-data.json`
  - Works consistently across all extension installation methods (dev, .vsix, marketplace)
  - Same file accessible regardless of where extension is installed
  - Cross-platform compatible

### Added
- Version number now displayed in status bar tooltip (e.g., "Click to refresh | v2.1.0")
- Helps confirm which extension version is running

### Documentation
- Updated CLAUDE.md with simplified token update command that works from any directory
- Clarified session file location in OS temp directory

## [2.0.3] - 2025-10-22

### Added
- Version number in status bar tooltip

## [2.0.2] - 2025-10-22

### Changed
- **Session Lifecycle Improvement**: Removed automatic token reset on extension deactivation
  - Sessions now persist across extension reloads and VS Code restarts
  - Session tracking aligns with Claude Code conversation lifecycle (not extension lifecycle)
  - Users manually start new sessions when beginning new Claude Code conversations

### Added
- **New Command**: "Claude: Start New Claude Code Session"
  - Prompts for optional session description
  - Resets token count to 0 for new conversation tracking
  - Creates new session entry in session-data.json

### Removed
- Auto-reset of session tokens in `deactivate()` function
  - Previous behavior: tokens reset to 0 every time extension reloaded
  - New behavior: tokens persist until user manually starts new session

### Documentation
- Updated CLAUDE.md with detailed session lifecycle explanation
- Added workflow examples for starting new sessions vs continuing existing ones
- Clarified when to start new sessions vs when to update tokens

## [2.0.1] - 2025-10-22

### Fixed
- **Resilient Data Fetching**: Extension no longer fails completely if web scraping fails
  - Web scraping (Claude.ai usage) and session token data (from `session-data.json`) are now handled independently
  - If web scraping fails, session token data is still displayed in status bar
  - Shows warning message when web scraping fails, but extension remains functional
  - Status bar tooltip indicates when Claude.ai data is unavailable

### Changed
- Improved error handling in data provider to gracefully degrade when web scraping encounters issues
- Status bar now intelligently shows available data even when one source fails

## [2.0.0] - 2025-10-21

### Major Changes
- **BREAKING**: Removed complex activity-based refresh scheduling - now uses simple fixed 5-minute interval
- **NEW**: Session token tracking integration - displays both Claude.ai usage AND session token usage
- **NEW**: Usage level indicator now based on actual Claude usage, not keyboard edits
- **Simplified**: Default refresh interval is now 5 minutes for all usage checks

### Added
- Session token usage display in status bar (e.g., "Claude: 45% | Tokens: 26%")
- Reads `session-data.json` to show current development session token usage
- **New Activity Level Logic**: Shows "Claude time remaining" based on actual usage
  - Idle (0-24%): Plenty of Claude time remaining
  - Light (25-49%): Quarter of usage consumed
  - Moderate (50-79%): Halfway through available usage
  - Heavy (80-100%): Running low on Claude time!
  - Calculated from MAX of Claude.ai % or session token %
- Enhanced tooltip shows:
  - Claude.ai usage percentage and reset time
  - Session token usage (current/limit/percentage)
  - Session ID
  - Usage level with description

### Removed
- Activity-based dynamic refresh scheduling (was redundant and conceptually flawed)
- `activityBasedRefresh` configuration option
- Complex `scheduleNextRefresh()` and `checkAndRescheduleIfNeeded()` logic
- VS Code edit tracking (text document changes, file saves, editor switches)
- Edit count and file change count metrics

### Changed
- Default `autoRefreshMinutes` changed from 15 to 5
- Refresh interval is now fixed (not dynamic based on activity)
- Status bar updates include session data from `session-data.json`
- Simplified configuration with single `autoRefreshMinutes` setting

### Technical Changes
- Integrated `SessionTracker` class for reading session data
- Updated `updateStatusBar()` to accept optional `sessionData` parameter
- New `updateStatusBarWithAllData()` helper consolidates all status bar updates
- Removed `activityCheckTimer` (no longer needed)
- **Rewrote `ActivityMonitor` class**: Now stateless, calculates from usage data on-demand
- `getStats()` now accepts `usageData` and `sessionData` parameters
- Activity level based on `Math.max(claudePercent, tokenPercent)` with thresholds: 25%, 50%, 80%
- Removed all VS Code event listeners (no longer tracking edits)

## [1.0.2] - 2025-10-20

### Fixed
- Fixed `waitForTimeout is not a function` error with Puppeteer v24
- Replaced deprecated `page.waitForTimeout()` with Promise-based `sleep()` helper
- Improved compatibility with latest Puppeteer API

## [1.0.1] - 2025-10-20

### Fixed
- Fixed "Cannot find Chrome" error by adding automatic Chrome/Edge detection
- Extension now finds and uses system-installed browsers (Chrome, Edge, Chromium)
- Added support for Scoop-installed Chrome
- Updated Puppeteer to v24.15.0 (from deprecated v21.0.0)
- Improved browser detection across Windows, macOS, and Linux

### Changed
- Extension no longer requires bundling Chromium (~150MB savings)
- Uses existing browser installation on user's system

## [1.0.0] - 2025-10-19

### Added
- Initial release of Claude Usage Monitor
- Status bar integration showing real-time usage percentage
- Tree view panel with detailed usage information
- Puppeteer-based web scraping of claude.ai/settings
- Session persistence for authentication (log in once, stay logged in)
- Color-coded visual indicators:
  - Green check (< 80% usage)
  - Orange warning (80-89% usage)
  - Red error (≥ 90% usage)
- Commands:
  - "Fetch Claude Usage Now" - Manual refresh
  - "Open Claude Settings Page" - Quick access to Claude.ai settings
- Configuration options:
  - `fetchOnStartup` - Auto-fetch on VS Code startup
  - `headless` - Run browser in background mode
  - `autoRefreshMinutes` - Automatic periodic refresh
- Progress notifications during data fetching
- Comprehensive error handling and user-friendly error messages
- Activity bar panel for easy access to usage details

### Features
- First-time setup wizard with guided login process
- Automatic session management via Chromium user data directory
- Smart retry logic for network failures
- Detailed tooltips on status bar item
- Supports both visible and headless browser modes
- Memory-efficient: browser closes after each fetch (optional keep-alive for auto-refresh)

### Technical Details
- Built with VS Code Extension API 1.80.0+
- Uses Puppeteer 21.0.0 for browser automation
- Regex-based data extraction from page content
- Session stored in `~/.claude-browser-session/`
- No credential storage or transmission
- Local-only data processing

## [1.1.0] - 2025-10-20

### Added
- **Smart Activity-Based Refresh** 🚀: Extension now monitors VS Code activity and adjusts refresh intervals dynamically
  - Heavy coding (100+ edits/15min): 5-minute refresh
  - Moderate activity (30-100 edits/15min): 15-minute refresh
  - Light activity (1-30 edits/15min): 30-minute refresh
  - Idle (no activity): 60-minute refresh
- **Activity Level Tooltip**: Status bar hover now displays current activity level and next refresh interval
  - Example: "Activity level: Heavy (5 min refresh)"
- New configuration option `claudeUsage.activityBasedRefresh` (default: `true`)
- Activity monitoring module (`activityMonitor.js`) tracks text edits, file saves, and editor changes
- Console logging of activity levels and next refresh time for debugging
- Smart session detection checks for existing cookies before launching browser
- Activity level checked on startup to set initial refresh interval

### Changed
- **Auto-Start Enabled by Default**: `claudeUsage.fetchOnStartup` now defaults to `true` - usage fetches automatically on VS Code startup
- **Headless Mode Enabled by Default**: `claudeUsage.headless` now defaults to `true` - browser runs hidden after initial login
- **Smart Headless Detection**: Browser automatically shows if login is needed (no session found), runs hidden otherwise
- Direct navigation to `https://claude.ai/settings/usage` in both `ensureLoggedIn()` and `fetchUsageData()` (skips homepage redirect)
- Removed unnecessary tab clicking and intermediate navigation logic from scraper
- Updated default `autoRefreshMinutes` from `0` to `15` (used only when activity-based refresh is disabled)
- Configuration descriptions updated to reflect new smart defaults

### Improved
- Faster initial load: eliminates redirect through `claude.ai/new` page
- Better performance: reduced navigation steps from 2+ to 1
- Smarter refresh scheduling based on actual coding activity
- More efficient session handling with cookie-based detection
- No browser window shown unless login is actually required

### Fixed
- Extension now works correctly with F5 debugging (removed unnecessary `preLaunchTask` from launch.json)

### Planned Features
- Usage history tracking and graphing
- Configurable alert thresholds
- Multiple account support
- Export usage data to CSV
- Desktop notifications when approaching limits
- Dark/light theme-aware icons

---

## Version Numbering

This extension follows [Semantic Versioning](https://semver.org/):
- **MAJOR** version for incompatible API changes
- **MINOR** version for new functionality in a backwards compatible manner
- **PATCH** version for backwards compatible bug fixes
