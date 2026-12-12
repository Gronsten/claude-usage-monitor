/** @format */

const vscode = require("vscode");
const { ClaudeUsageScraper } = require("./scraper");
const { UsageHistory } = require("./usageHistory");
const { calculateResetClockTime, formatResetAt } = require("./utils");
const { ActivityMonitor } = require("./activityMonitor");

class UsageDataProvider {
  constructor() {
    this._onDidChangeTreeData = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    this.usageData = null;
    this.sessionData = null;
    this.scraper = new ClaudeUsageScraper();
    this.usageHistory = new UsageHistory();
    this.isFirstFetch = true;
  }

  /**
   * Update session data and refresh tree view
   * @param {Object} sessionData - Session data from SessionTracker
   */
  updateSessionData(sessionData) {
    this.sessionData = sessionData;
    this.refresh();
  }

  /**
   * Refresh the tree view
   */
  refresh() {
    this._onDidChangeTreeData.fire();
  }

  /**
   * Get tree item representation
   * @param {UsageTreeItem} element
   * @returns {vscode.TreeItem}
   */
  getTreeItem(element) {
    return element;
  }

  /**
   * Get children for tree view
   * @param {UsageTreeItem} element
   * @returns {Promise<UsageTreeItem[]>}
   */
  async getChildren(element) {
    if (!this.usageData) {
      return [
        new UsageTreeItem(
          'Click status bar or run "Fetch Claude Usage Now" command',
          "",
          vscode.TreeItemCollapsibleState.None,
          "info"
        ),
      ];
    }

    // Format timestamp
    const time = this.usageData.timestamp.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    // Add single-line sparkline for usage activity (16 chars × 3 data points = 48 min)
    const sparklineData = await this.usageHistory.getFiveHourSparkline(
      16,
      3,
      false // Use single-line block characters
    );

    const items = [
      new UsageTreeItem(
        sparklineData,  // Use sparkline as label (no value = no colon)
        "",  // Empty value
        vscode.TreeItemCollapsibleState.None,
        "graph"
      )
    ];

    // Icon follows the pace-based level (is usage outpacing the time left in the window?)
    const paceLevel = new ActivityMonitor().getActivityLevel(this.usageData);
    const usageLevel = { high: "critical", medium: "warning", low: "normal" }[paceLevel];

    items.push(
      new UsageTreeItem(
        "Session usage",
        `${this.usageData.usagePercent}%`,
        vscode.TreeItemCollapsibleState.None,
        usageLevel
      )
    );

    // Calculate reset time in real clock format (24-hour)
    // Prefer the exact reset timestamp (same value the tooltip shows); fall back to the relative text
    const resetClockTime =
      formatResetAt(this.usageData.resetsAt) ||
      calculateResetClockTime(this.usageData.resetTime);
    items.push(
      new UsageTreeItem(
        "Resets in",
        `${this.usageData.resetTime} (${resetClockTime})`,
        vscode.TreeItemCollapsibleState.None,
        "time"
      )
    );

    // Weekly window: same graph style as the session graph above (block characters showing
    // usage activity per time slice), then the weekly usage and reset. Hidden when the API
    // reported no weekly value.
    if (this.usageData.usagePercentWeek !== null && this.usageData.usagePercentWeek !== undefined) {
      const weekGraph = await this.usageHistory.getWeekSparkline();
      items.push(
        new UsageTreeItem(
          weekGraph,  // graph as label (no value = no colon), like the session graph
          "",
          vscode.TreeItemCollapsibleState.None,
          "graph"
        )
      );
      items.push(
        new UsageTreeItem(
          "Week usage",
          `${this.usageData.usagePercentWeek}%`,
          vscode.TreeItemCollapsibleState.None,
          "info"  // neutral: the pace level is only defined for the 5-hour session
        )
      );
      if (this.usageData.resetTimeWeek) {
        const weekResetClock = formatResetAt(this.usageData.resetsAtWeek, true);
        items.push(
          new UsageTreeItem(
            "Resets in",
            `${this.usageData.resetTimeWeek}${weekResetClock ? ` (${weekResetClock})` : ""}`,
            vscode.TreeItemCollapsibleState.None,
            "time"
          )
        );
      }
    }

    // Add session token usage if available
    if (this.sessionData && this.sessionData.tokenUsage) {
      const tokenPercent = Math.round(
        (this.sessionData.tokenUsage.current /
          this.sessionData.tokenUsage.limit) *
          100
      );

      // Determine token usage level for icon (matches activityMonitor thresholds)
      let tokenUsageLevel = "normal";
      if (tokenPercent >= 80) {
        tokenUsageLevel = "critical";  // Heavy: 80-100%
      } else if (tokenPercent >= 50) {
        tokenUsageLevel = "warning";   // Moderate: 50-79%
      } else if (tokenPercent >= 25) {
        tokenUsageLevel = "info";      // Light: 25-49%
      }
      // else: normal (idle: 0-24%)

      items.push(
        new UsageTreeItem(
          "Tokens",
          `~${this.sessionData.tokenUsage.current.toLocaleString()} / ${this.sessionData.tokenUsage.limit.toLocaleString()} (~${tokenPercent}%)`,
          vscode.TreeItemCollapsibleState.None,
          tokenUsageLevel
        )
      );
    }

    items.push(
      new UsageTreeItem(
        "Last updated",
        time,
        vscode.TreeItemCollapsibleState.None,
        "clock"
      )
    );

    return items;
  }

  /**
   * Reset the saved browser login (see ClaudeUsageScraper.clearSession) and
   * drop cached web usage so the tree does not show stale data.
   * @returns {Promise<boolean>} True if a session directory was removed
   */
  async clearSession() {
    const removed = await this.scraper.clearSession();
    this.usageData = null;
    this.refresh();
    return removed;
  }

  /**
   * Fetch usage data from Claude.ai
   * Note: This method is resilient - it will succeed even if web scraping fails
   * since session token data is read from local JSON file independently
   */
  async fetchUsage() {
    return vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Fetching Claude usage data...",
        cancellable: false,
      },
      async (progress) => {
        let webScrapeFailed = false;
        let webScrapeError = null;

        try {
          progress.report({ increment: 0, message: "Initializing browser..." });

          // Check if we have an existing session for smart headless mode
          const hasSession = this.scraper.hasExistingSession();
          const needsLogin = this.isFirstFetch && !hasSession;

          // Initialize scraper if needed
          // Show browser window only if login is required
          if (!this.scraper.isInitialized) {
            await this.scraper.initialize(!hasSession);
          }

          progress.report({
            increment: 30,
            message: "Checking authentication...",
          });

          // Ensure logged in (only needed first time)
          if (this.isFirstFetch) {
            await this.scraper.ensureLoggedIn();
            this.isFirstFetch = false;
          }

          progress.report({ increment: 60, message: "Fetching usage data..." });

          // Fetch usage data from web scrape
          this.usageData = await this.scraper.fetchUsageData();

          // Save data point to history for sparkline generation
          if (this.usageData) {
            await this.usageHistory.addDataPoint(
              this.usageData.usagePercent,
              this.usageData.usagePercentWeek ?? null
            );
          }

          progress.report({ increment: 100, message: "Complete!" });
        } catch (error) {
          // Web scrape failed, but don't fail the entire operation
          // Session token data can still be read from local JSON
          console.error("Web scrape failed:", error);
          webScrapeFailed = true;
          webScrapeError = error;

          // Keep existing usage data if available, or set to null
          if (!this.usageData) {
            this.usageData = null;
          }
        }

        // Always refresh tree view (will show session data even if web scrape failed)
        this.refresh();

        // A verification prompt is already showing; stay quiet so polling doesn't spam toasts
        if (webScrapeFailed && webScrapeError && webScrapeError.code === "VERIFICATION_PENDING") {
          return;
        }

        // Show appropriate message based on what succeeded
        if (webScrapeFailed) {
          vscode.window.showWarningMessage(
            `⚠️ Web scrape failed: ${webScrapeError.message}. Session token data still available.`
          );
        } else {
          // Show success message with data source indicator
          const usageIcon = this.usageData.usagePercent >= 80 ? "⚠️" : "✅";
          const dataSource = this.usageData.rawData ? "🚀 API" : "📄 HTML";
          const resetClockTime = calculateResetClockTime(
            this.usageData.resetTime
          );

          const message = `${usageIcon} Claude Usage: ${this.usageData.usagePercent}% | Resets: ${this.usageData.resetTime} (${resetClockTime}) | ${dataSource}`;

          vscode.window.showInformationMessage(message);
        }
      }
    );
  }

  /**
   * Dispose of resources
   */
  dispose() {
    if (this.scraper) {
      this.scraper.close().catch((err) => {
        console.error("Error closing scraper:", err);
      });
    }
  }
}

/**
 * Tree item for usage data display
 */
class UsageTreeItem extends vscode.TreeItem {
  /**
   * @param {string} label
   * @param {string} value
   * @param {vscode.TreeItemCollapsibleState} collapsibleState
   * @param {string} iconType
   */
  constructor(label, value, collapsibleState, iconType = "info") {
    const displayLabel = value ? `${label}: ${value}` : label;
    super(displayLabel, collapsibleState);

    this.tooltip = displayLabel;
    this.description = "";

    // Set icon based on type
    switch (iconType) {
      case "critical":
        this.iconPath = new vscode.ThemeIcon(
          "error",
          new vscode.ThemeColor("errorForeground")
        );
        break;
      case "warning":
        this.iconPath = new vscode.ThemeIcon(
          "warning",
          new vscode.ThemeColor("editorWarning.foreground")
        );
        break;
      case "normal":
        this.iconPath = new vscode.ThemeIcon(
          "check",
          new vscode.ThemeColor("testing.iconPassed")
        );
        break;
      case "time":
        this.iconPath = new vscode.ThemeIcon("clock");
        break;
      case "clock":
        this.iconPath = new vscode.ThemeIcon("history");
        break;
      case "graph":
        this.iconPath = new vscode.ThemeIcon("graph-line");
        break;
      case "info":
        this.iconPath = new vscode.ThemeIcon(
          "info",
          new vscode.ThemeColor("editorInfo.foreground")
        );
        break;
      default:
        this.iconPath = new vscode.ThemeIcon("info");
        break;
    }
  }
}

module.exports = { UsageDataProvider };
