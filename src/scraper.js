const puppeteer = require('puppeteer');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const vscode = require('vscode');
const { parseUsageModalText } = require('./utils');
// Claude.ai serves usage as a settings modal on a hash route
const DEFAULT_USAGE_URL = 'https://claude.ai/new#settings/usage';

class ClaudeUsageScraper {
    constructor() {
        this.browser = null;
        this.page = null;
        this.sessionDir = path.join(os.homedir(), '.claude-browser-session');
        this.isInitialized = false;
        // The browser picks a free debugging port itself (--remote-debugging-port=0)
        // and records it in <sessionDir>/DevToolsActivePort. We never hardcode a port,
        // so another tool's Chrome on 9222 can no longer be mistaken for ours.
        this.isConnectedBrowser = false; // Track if we connected vs launched
        this.apiEndpoint = null; // Captured API endpoint URL
        this.apiHeaders = null; // Captured API request headers
        this.verifying = null; // Promise while a human-verification flow is running
    }

    /**
     * Helper function to wait/sleep (replacement for deprecated page.waitForTimeout)
     * @param {number} ms - Milliseconds to wait
     * @returns {Promise<void>}
     */
    async sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Find Chrome executable on the system
     * @returns {string|null} Path to Chrome executable or null
     */
    findChrome() {
        const possiblePaths = [];

        if (process.platform === 'win32') {
            possiblePaths.push(
                // Google Chrome locations
                'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
                'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
                path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
                // Scoop package manager
                'C:\\AppInstall\\scoop\\apps\\googlechrome\\current\\chrome.exe',
                // Microsoft Edge (Chromium-based)
                'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
                'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
            );
        } else if (process.platform === 'darwin') {
            possiblePaths.push(
                '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
            );
        } else {
            possiblePaths.push(
                '/usr/bin/google-chrome',
                '/usr/bin/chromium-browser',
                '/usr/bin/chromium'
            );
        }

        // Find first existing path
        for (const chromePath of possiblePaths) {
            try {
                if (fs.existsSync(chromePath)) {
                    console.log(`Found Chrome at: ${chromePath}`);
                    return chromePath;
                }
            } catch (err) {
                // Continue to next path
            }
        }

        console.log('Chrome not found in common locations, will use Puppeteer default');
        return null;
    }

    /**
     * Read the debugging endpoint of the browser that owns our session directory.
     * Chrome writes DevToolsActivePort (line 1: port, line 2: browser WebSocket
     * path, which contains a per-run GUID) into its user data dir. Only a browser
     * started on this session dir can have written it, so this identifies OUR
     * browser and never another tool's.
     * @returns {string|null} ws:// endpoint, or null if none is recorded
     */
    readSavedEndpoint() {
        try {
            const file = path.join(this.sessionDir, 'DevToolsActivePort');
            const [port, wsPath] = fs.readFileSync(file, 'utf8').split(/\r?\n/);
            if (!/^\d+$/.test(port || '') || !(wsPath || '').startsWith('/devtools/browser/')) {
                return null;
            }
            return `ws://127.0.0.1:${port}${wsPath}`;
        } catch (error) {
            return null; // no file: no browser of ours is running
        }
    }

    /**
     * Try to connect to the browser we started earlier (same session dir).
     * A stale DevToolsActivePort (browser crashed) simply fails to connect.
     * @returns {Promise<boolean>} True if connected successfully
     */
    async tryConnectToExisting() {
        const browserWSEndpoint = this.readSavedEndpoint();
        if (!browserWSEndpoint) {
            return false;
        }
        try {
            this.browser = await puppeteer.connect({
                browserWSEndpoint,
                defaultViewport: null // Use the browser's viewport
            });

            // Reuse a tab that is already on Claude (ours from an earlier run);
            // otherwise open a dedicated tab. Never adopt an arbitrary tab.
            const pages = await this.browser.pages();
            this.page = pages.find(page => page.url().includes('claude.ai')) || null;
            if (!this.page) {
                this.page = await this.browser.newPage();
            }

            // Use the browser's real version (minus the "Headless" marker) as user agent
            await this.applyUserAgent();

            // Set up request interception to capture API calls
            await this.setupRequestInterception();

            this.isInitialized = true;
            this.isConnectedBrowser = true; // Mark as connected (not launched)
            console.log('Successfully connected to existing browser');
            return true;
        } catch (error) {
            console.log('Could not connect to existing browser:', error.message);
            return false;
        }
    }

    /**
     * Check if session is logged in by looking for session files
     * @returns {boolean} True if likely logged in
     */
    hasExistingSession() {
        try {
            // Check if session directory exists and has cookie files
            if (!fs.existsSync(this.sessionDir)) {
                return false;
            }

            // Look for Chrome's cookie files in the session directory
            const cookieFiles = [
                path.join(this.sessionDir, 'Default', 'Cookies'),
                path.join(this.sessionDir, 'Default', 'Network', 'Cookies')
            ];

            for (const cookieFile of cookieFiles) {
                if (fs.existsSync(cookieFile)) {
                    const stats = fs.statSync(cookieFile);
                    // If cookie file exists and has content, likely logged in
                    if (stats.size > 0) {
                        return true;
                    }
                }
            }

            return false;
        } catch (error) {
            console.log('Error checking session:', error);
            return false;
        }
    }

    /**
     * Initialize the Puppeteer browser instance
     * @param {boolean} forceHeaded - Force browser to show (for login)
     */
    async initialize(forceHeaded = false) {
        // Check if browser is still connected
        if (this.isInitialized && this.browser) {
            try {
                // Test if browser is still alive
                await this.browser.version();
                return; // Browser is still running, reuse it
            } catch (error) {
                // Browser was closed, reset state
                this.browser = null;
                this.page = null;
                this.isInitialized = false;
            }
        }

        // First, try to connect to an existing browser instance
        const connected = await this.tryConnectToExisting();
        if (connected) {
            return; // Successfully connected to existing browser
        }

        // No existing browser found, launch a new one
        const config = vscode.workspace.getConfiguration('claudeUsage');
        const userHeadless = config.get('headless', true);

        // Use headless mode unless forced to show or user disabled headless
        const headless = forceHeaded ? false : userHeadless;

        try {
            // Try to find Chrome executable path
            const executablePath = this.findChrome();

            const launchOptions = {
                headless: headless ? 'new' : false,
                userDataDir: this.sessionDir,
                args: [
                    '--no-sandbox',
                    '--disable-setuid-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-blink-features=AutomationControlled',
                    '--remote-debugging-port=0' // Chrome picks a free port and records it in DevToolsActivePort
                ],
                defaultViewport: {
                    width: 1280,
                    height: 800
                }
            };

            // Add executablePath if found
            if (executablePath) {
                launchOptions.executablePath = executablePath;
            }

            console.log('Launching new browser with a dynamic remote debugging port');
            this.browser = await puppeteer.launch(launchOptions);

            this.page = await this.browser.newPage();

            // Use the browser's real version (minus the "Headless" marker) as user agent
            await this.applyUserAgent();

            // Set up request interception to capture API calls
            await this.setupRequestInterception();

            this.isInitialized = true;
            this.isConnectedBrowser = false; // Mark as launched (not connected)
            console.log('Successfully launched new browser');
        } catch (error) {
            // If browser is already running error, provide helpful message
            if (error.message.includes('already running')) {
                throw new Error('Browser session is locked by another process. Please close all Chrome/Edge windows and try again, or restart VSCode.');
            }
            throw new Error(`Failed to launch browser: ${error.message}. Make sure Chromium is installed.`);
        }
    }

    /**
     * Get the configured usage page URL.
     * Claude.ai now serves usage as a settings modal on a hash route
     * (https://claude.ai/new#settings/usage); the old /settings/usage path is gone.
     * @returns {string}
     */
    getUsageUrl() {
        const url = vscode.workspace.getConfiguration('claudeUsage').get('usageUrl');
        return (url && url.trim()) || DEFAULT_USAGE_URL;
    }

    /**
     * Whether an error means the browser/tab we hold was closed or detached
     * (e.g. the user closed the window). These are recoverable by reconnecting.
     * @param {Error} error
     * @returns {boolean}
     */
    isStaleBrowserError(error) {
        return /detached Frame|Target closed|Session closed|Connection closed|Browser has disconnected|Execution context was destroyed/i
            .test((error && error.message) || '');
    }

    /**
     * Forget the browser/tab references so the next ensureReady() rebuilds them.
     * Does not close anything.
     */
    resetBrowserState() {
        // Drop our CDP connection (does not close the browser) so it is not leaked
        if (this.browser) {
            try { this.browser.disconnect(); } catch (error) { /* already gone */ }
        }
        this.browser = null;
        this.page = null;
        this.isInitialized = false;
        this.isConnectedBrowser = false;
    }

    /**
     * Make sure we hold a live browser AND a live tab before navigating.
     * initialize() only runs when isInitialized is false, so a browser or tab the
     * user closed would otherwise stay referenced and fail with
     * "Attempted to use detached Frame" on every refresh.
     */
    async ensureReady() {
        let browserAlive = false;
        if (this.browser) {
            try {
                await this.browser.version();
                browserAlive = true;
            } catch (error) {
                browserAlive = false;
            }
        }

        if (!browserAlive) {
            console.log('Browser is gone; reconnecting/relaunching');
            this.resetBrowserState();
            await this.initialize();
            return;
        }

        let pageAlive = false;
        if (this.page && !this.page.isClosed()) {
            try {
                await this.page.evaluate(() => 1);
                pageAlive = true;
            } catch (error) {
                pageAlive = false;
            }
        }

        if (!pageAlive) {
            console.log('Tab is gone; opening a new one');
            this.page = await this.browser.newPage();
            await this.applyUserAgent();
            await this.setupRequestInterception();
        }
    }

    /**
     * Navigate to the usage page.
     * Hash-only navigations do not reload the page (so no fresh API calls would fire),
     * so we go through about:blank first to force a full load every time.
     */
    async navigateToUsage() {
        const target = this.getUsageUrl();
        const maxAttempts = 3;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                await this.page.goto('about:blank');
                // 'domcontentloaded' rather than 'networkidle2': claude.ai keeps
                // long-lived connections open, so the network may never go idle.
                // Callers wait for the usage content to render themselves.
                await this.page.goto(target, {
                    waitUntil: 'domcontentloaded',
                    timeout: 30000
                });
                return;
            } catch (error) {
                // net::ERR_ABORTED happens when claude.ai's client-side router
                // redirects mid-navigation. If we ended up on claude.ai anyway,
                // the page is usable; otherwise retry.
                const aborted = /ERR_ABORTED/.test(error.message);
                if (aborted && this.page.url().includes('claude.ai')) {
                    console.log('Navigation aborted by redirect; page is on claude.ai, continuing');
                    return;
                }
                if (aborted && attempt < maxAttempts) {
                    console.log(`Navigation aborted (attempt ${attempt}/${maxAttempts}), retrying...`);
                    await this.sleep(1000);
                    continue;
                }
                throw error;
            }
        }
    }

    /**
     * Set the page user agent to the browser's real one, minus the "Headless" marker.
     * A hardcoded version goes stale and mismatches the browser's real fingerprint,
     * which bot protection treats as suspicious.
     */
    async applyUserAgent() {
        const ua = (await this.browser.userAgent()).replace('HeadlessChrome', 'Chrome');
        await this.page.setUserAgent(ua);
    }

    /**
     * Detect a Cloudflare "verify you are human" interstitial on the current page.
     * Tolerant of pages stuck loading: gives up (returns false) after 5 seconds.
     * @returns {Promise<boolean>}
     */
    async isChallengePage() {
        try {
            if (/__cf_chl/.test(this.page.url())) {
                return true;
            }
            const check = this.page.evaluate(() => {
                const text = (document.title + ' ' + (document.body ? document.body.innerText : '')).toLowerCase();
                return text.includes('just a moment') ||
                    text.includes('performing security verification') ||
                    text.includes('verify you are human');
            });
            const timeout = new Promise(resolve => setTimeout(() => resolve(false), 5000));
            return await Promise.race([check, timeout]);
        } catch (error) {
            return false; // Page navigating/closing: treat as not a challenge
        }
    }

    /**
     * Fully shut down the browser, even one we only connected to (CDP Browser.close).
     */
    async shutdownBrowser() {
        try {
            if (this.browser) {
                await this.browser.close();
            }
        } catch (error) {
            console.log('Browser shutdown error (ignored):', error.message);
        }
        this.browser = null;
        this.page = null;
        this.isInitialized = false;
        this.isConnectedBrowser = false;
        await this.sleep(1500); // let the profile lock release before relaunching
    }

    /**
     * Hand a Cloudflare challenge to the user: relaunch the browser visibly, wait for
     * them to complete it, then return to the user's headless preference.
     * Concurrent callers get a VERIFICATION_PENDING error so polling does not
     * spawn repeated windows/prompts.
     */
    async resolveChallenge() {
        if (this.verifying) {
            return this.verifying;
        }
        this.verifying = (async () => {
            const wasHeadless = (await this.browser.version()).includes('Headless');
            console.log('Cloudflare challenge detected; requesting human verification');
            if (wasHeadless) {
                await this.shutdownBrowser();
                await this.initialize(true); // headed
                await this.navigateToUsage().catch(() => { /* challenge page may abort; keep waiting */ });
            }

            vscode.window.showInformationMessage(
                'Claude.ai needs a quick human verification. Please complete it in the browser window; the extension will continue automatically.'
            );

            const deadline = Date.now() + 5 * 60 * 1000;
            while (await this.isChallengePage()) {
                if (Date.now() > deadline) {
                    throw new Error('Human verification timed out. Run "Fetch Claude Usage Now" to try again.');
                }
                await this.sleep(2000);
            }
            console.log('Human verification completed');

            // Return to the user's headless preference now that clearance cookies are saved
            const headlessPref = vscode.workspace.getConfiguration('claudeUsage').get('headless', true);
            if (wasHeadless && headlessPref) {
                await this.shutdownBrowser();
                await this.initialize(false);
            }
            await this.navigateToUsage();
            if (await this.isChallengePage()) {
                throw new Error('Cloudflare is still challenging the headless browser. Set claudeUsage.headless to false.');
            }
        })();
        try {
            await this.verifying;
        } finally {
            this.verifying = null;
        }
    }

    /**
     * Navigate to the usage page, handling Cloudflare challenges.
     */
    async gotoUsagePage() {
        if (this.verifying) {
            const pending = new Error('Waiting for human verification in the browser window.');
            pending.code = 'VERIFICATION_PENDING';
            throw pending;
        }

        await this.ensureReady();

        let navError = null;
        try {
            await this.navigateToUsage();
        } catch (error) {
            navError = error;
        }

        if (await this.isChallengePage()) {
            await this.resolveChallenge();
        } else if (navError) {
            throw navError;
        }
    }

    /**
     * Ensure user is logged into Claude.ai
     * Will wait for manual login if necessary
     */
    async ensureLoggedIn() {
        try {
            // Navigate directly to the usage settings view
            await this.gotoUsagePage();

            // Wait a moment for any redirects
            await this.sleep(2000);

            const currentUrl = this.page.url();

            // If URL contains 'login' or 'auth', user needs to log in
            if (currentUrl.includes('login') || currentUrl.includes('auth')) {
                vscode.window.showInformationMessage(
                    'Please log in to Claude.ai in the browser window. The extension will continue once you are logged in.',
                    { modal: false }
                );

                // Wait for navigation away from login page (max 5 minutes)
                try {
                    await this.page.waitForFunction(
                        () => {
                            const url = window.location.href;
                            return !url.includes('login') && !url.includes('auth');
                        },
                        { timeout: 300000 } // 5 minutes
                    );

                    vscode.window.showInformationMessage('Login successful! Session saved for future use.');
                } catch (timeoutError) {
                    throw new Error('Login timeout. Please try again and complete the login process.');
                }
            }
        } catch (error) {
            // Keep the real cause visible; the friendly message below hides it
            console.error(`ensureLoggedIn failed at ${this.page && this.page.url()}:`, error.message);
            if (/Navigation timeout/.test(error.message)) {
                throw new Error('Timed out loading Claude.ai (network problem or a blocked security check).');
            }
            throw error;
        }
    }

    /**
     * Set up request interception to capture Claude API calls
     */
    async setupRequestInterception() {
        try {
            // Enable request interception
            await this.page.setRequestInterception(true);

            // Listen for API requests
            this.page.on('request', (request) => {
                const url = request.url();

                // Capture the usage API endpoint
                if (url.includes('/api/organizations/') && url.includes('/usage')) {
                    this.apiEndpoint = url;
                    this.apiHeaders = {
                        ...request.headers(),
                        'Content-Type': 'application/json'
                    };
                    console.log('Captured API endpoint:', this.apiEndpoint);
                }

                // Always continue the request
                request.continue();
            });

            console.log('Request interception enabled for API capture');
        } catch (error) {
            console.warn('Failed to set up request interception:', error.message);
            // Don't throw - fall back to HTML scraping
        }
    }

    /**
     * Calculate human-readable reset time from ISO timestamp
     * @param {string} isoTimestamp - ISO 8601 timestamp
     * @returns {string} Human-readable time remaining
     */
    calculateResetTime(isoTimestamp) {
        if (!isoTimestamp) {
            return 'Unknown';
        }

        try {
            const resetDate = new Date(isoTimestamp);
            const now = new Date();
            const diffMs = resetDate - now;

            if (diffMs <= 0) {
                return 'Soon';
            }

            const hours = Math.floor(diffMs / (1000 * 60 * 60));
            const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

            if (hours > 24) {
                const days = Math.floor(hours / 24);
                const remainingHours = hours % 24;
                return `${days}d ${remainingHours}h`;
            } else if (hours > 0) {
                return `${hours}h ${minutes}m`;
            } else {
                return `${minutes}m`;
            }
        } catch (error) {
            console.error('Error calculating reset time:', error);
            return 'Unknown';
        }
    }

    /**
     * Process API response and convert to expected format
     * @param {object} apiResponse - Raw API response
     * @returns {object} Processed usage data
     */
    processApiResponse(apiResponse) {
        try {
            // Log the field names once per fetch: Claude.ai has renamed these before,
            // and this is the quickest way to spot a new weekly field.
            console.log('Usage API fields:', Object.keys(apiResponse).join(', '));

            const fiveHoursUsage = apiResponse.five_hour?.utilization || 0;
            const resetsAtFiveHour = apiResponse.five_hour?.resets_at || null;

            // "This week" bar in the usage modal. The legacy seven_day limit was deprecated
            // and reported nothing useful; the weekly section replaced it. A missing value is
            // null (not 0) so the UI can hide the weekly row instead of showing a false 0%.
            const weekUtilization = apiResponse.seven_day?.utilization;
            const resetsAtWeek = apiResponse.seven_day?.resets_at || null;

            return {
                usagePercent: fiveHoursUsage,
                resetTime: this.calculateResetTime(resetsAtFiveHour),
                resetsAt: resetsAtFiveHour,          // exact ISO reset time of the 5-hour window
                usagePercentWeek: typeof weekUtilization === 'number' ? weekUtilization : null,
                resetTimeWeek: resetsAtWeek ? this.calculateResetTime(resetsAtWeek) : null,
                resetsAtWeek,                        // exact ISO reset time of the weekly window
                timestamp: new Date(),
                rawData: apiResponse // Keep raw data for future use
            };

        } catch (error) {
            console.error('Error processing API response:', error);
            throw new Error('Failed to process API response data');
        }
    }

    /**
     * Fetch usage data from Claude.ai settings/usage page
     * @returns {Promise<{usagePercent: number, resetTime: string, timestamp: Date}>}
     */
    async fetchUsageData(isRetry = false) {
        try {
            // Navigate directly to the usage page to trigger API calls
            await this.gotoUsagePage();

            // Wait for page to load and potentially capture API endpoint
            await this.sleep(2000);

            // If we captured the API endpoint, use it directly for faster, more reliable data
            if (this.apiEndpoint && this.apiHeaders) {
                try {
                    console.log('Using captured API endpoint for direct access');

                    // Get cookies from the page context
                    const cookies = await this.page.cookies();
                    const cookieString = cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');

                    // Make direct API call within page context to use browser's auth
                    const response = await this.page.evaluate(async (endpoint, headers, cookieString) => {
                        const response = await fetch(endpoint, {
                            method: 'GET',
                            headers: {
                                ...headers,
                                'Cookie': cookieString
                            }
                        });

                        if (!response.ok) {
                            throw new Error(`API request failed: ${response.status}`);
                        }

                        return await response.json();
                    }, this.apiEndpoint, this.apiHeaders, cookieString);

                    // Process API response and return
                    console.log('Successfully fetched data via API');
                    return this.processApiResponse(response);

                } catch (apiError) {
                    console.log('API call failed, falling back to HTML scraping:', apiError.message);
                    // Fall through to HTML scraping fallback
                }
            }

            // Fallback: Extract text content and parse usage data from HTML
            console.log('Using HTML scraping method');

            // The usage modal renders client-side; give it a chance to appear.
            // Current layout: "Current session ... 9%"; older layout: "45% used".
            await this.page.waitForFunction(
                () => /Current session[\s\S]{0,200}?\d+\s*%/i.test(document.body.innerText) ||
                    /\d+%\s*used/i.test(document.body.innerText),
                { timeout: 20000 }
            ).catch(() => { /* handled below via null check */ });
            const bodyText = await this.page.evaluate(() => document.body.innerText);

            const modal = parseUsageModalText(bodyText);
            if (!modal.session) {
                console.error('Usage scrape found no percentage. Page text sample:', bodyText.substring(0, 500));
                throw new Error('Could not find usage percentage on settings page. The page layout may have changed.');
            }

            // Same shape as processApiResponse so the rest of the extension is unaware of the source
            const resetsAt = modal.session.resetsAt ? modal.session.resetsAt.toISOString() : null;
            const resetsAtWeek = modal.week && modal.week.resetsAt ? modal.week.resetsAt.toISOString() : null;
            return {
                usagePercent: modal.session.percent,
                resetTime: resetsAt ? this.calculateResetTime(resetsAt) : 'Unknown',
                resetsAt,
                usagePercentWeek: modal.week ? modal.week.percent : null,
                resetTimeWeek: resetsAtWeek ? this.calculateResetTime(resetsAtWeek) : null,
                resetsAtWeek,
                timestamp: new Date()
            };

        } catch (error) {
            // The user closed the browser/tab mid-session: rebuild and retry once
            if (!isRetry && this.isStaleBrowserError(error)) {
                console.log('Stale browser/tab detected, recovering:', error.message);
                this.resetBrowserState();
                return this.fetchUsageData(true);
            }
            if (error.message.includes('timeout')) {
                throw new Error('Usage page took too long to load. Please try again.');
            }
            throw error;
        }
    }

    /**
     * Force-stop any Chrome/Edge/Chromium process whose command line uses our
     * session directory (the profile locks until they exit). Best effort.
     * @returns {Promise<void>}
     */
    killSessionBrowsers() {
        return new Promise(resolve => {
            const done = () => setTimeout(resolve, 1500); // let file locks release
            if (process.platform === 'win32') {
                // The directory is passed via the environment, not the command line,
                // so this PowerShell process never matches its own filter.
                const script = '$d=$env:CU_SESSION_DIR; Get-CimInstance Win32_Process | ' +
                    "Where-Object { $_.Name -match 'chrome|msedge|chromium' -and $_.CommandLine -and " +
                    '$_.CommandLine.IndexOf($d,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | ' +
                    'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }';
                execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
                    { env: { ...process.env, CU_SESSION_DIR: this.sessionDir }, windowsHide: true },
                    done);
            } else {
                execFile('pkill', ['-f', `--user-data-dir=${this.sessionDir}`], done);
            }
        });
    }

    /**
     * Reset a stuck login: close the background browser (including one this
     * session only connected to, or one left over from an earlier session),
     * delete the saved session directory and forget cached request state. The
     * next fetch launches a visible browser for a fresh login.
     * @returns {Promise<boolean>} True if a session directory was removed
     */
    async clearSession() {
        // Attach to an orphaned browser of ours so Browser.close can stop it.
        if (!this.browser) {
            await this.tryConnectToExisting();
        }
        await this.shutdownBrowser();
        // A browser started by an older version (fixed port, stale or missing
        // DevToolsActivePort) cannot be reached over CDP and would keep the
        // profile locked, so stop anything still using our session dir.
        await this.killSessionBrowsers();

        let removed = false;
        if (fs.existsSync(this.sessionDir)) {
            // Chrome can hold files briefly after exit (notably on Windows): retry.
            fs.rmSync(this.sessionDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
            removed = true;
        }
        this.apiEndpoint = null;
        this.apiHeaders = null;
        this.verifying = null;
        return removed;
    }

    /**
     * Close/disconnect from the browser instance
     * Only closes the browser if we launched it; disconnects if we connected to existing
     */
    async close() {
        if (this.browser) {
            if (this.isConnectedBrowser) {
                // We connected to an existing browser, just disconnect
                await this.browser.disconnect();
                console.log('Disconnected from shared browser');
            } else {
                // We launched this browser, close it completely
                await this.browser.close();
                console.log('Closed browser instance');
            }
            this.browser = null;
            this.page = null;
            this.isInitialized = false;
            this.isConnectedBrowser = false;
        }
    }
}

module.exports = { ClaudeUsageScraper };
