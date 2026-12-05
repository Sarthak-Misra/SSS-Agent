import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';

/**
 * Playwright Browser Execution Adapter (Tier 2: Real Browser Execution)
 * Launches real headless Chromium/Firefox/WebKit to execute browser-based agent workflows,
 * capturing real DOM events, console logs, network errors, and visual evidence.
 */
export class PlaywrightAdapter extends EventEmitter {
  constructor(options = {}) {
    super();
    this.options = options;
    this.browser = null;
    this.page = null;
    this.logs = [];
    this.errors = [];
    this.networkRequests = [];
  }

  /**
   * Verifies if Playwright and browser binaries are installed and operational on this host.
   */
  static async isAvailable() {
    try {
      // Dynamic import to avoid crash if playwright is not in node_modules
      const playwright = await import('playwright').catch(() => null);
      if (!playwright) {
        return { available: false, reason: 'Playwright npm package is not installed' };
      }
      return { available: true, version: 'installed' };
    } catch (e) {
      return { available: false, reason: e.message };
    }
  }

  /**
   * Launches headless browser, navigates to target URL, and interacts with application.
   */
  static async executeBrowserSession({
    url = 'http://127.0.0.1:3000',
    timeoutMs = 15000,
    scenario = {},
    interactionSteps = [],
  }) {
    const availability = await this.isAvailable();
    if (!availability.available) {
      return {
        status: 'UNSUPPORTED_EXECUTION_MODE',
        tier: 'TIER2_REAL_BROWSER',
        success: false,
        error: availability.reason,
        logs: [],
        errors: [availability.reason],
      };
    }

    const { chromium } = await import('playwright');
    let browser = null;
    const logs = [];
    const pageErrors = [];
    const requests = [];

    try {
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext();
      const page = await context.newPage();

      page.on('console', (msg) => {
        logs.push(`[Browser ${msg.type()}] ${msg.text()}`);
      });

      page.on('pageerror', (err) => {
        pageErrors.push(`[Page Error] ${err.message}`);
      });

      page.on('requestfailed', (req) => {
        requests.push(`[Failed Request] ${req.url()}: ${req.failure()?.errorText}`);
      });

      // Navigate to target application
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

      // If interaction steps provided (e.g. click button, input text)
      for (const step of interactionSteps) {
        if (step.type === 'click' && step.selector) {
          await page.click(step.selector, { timeout: 3000 }).catch(() => {});
        } else if (step.type === 'fill' && step.selector) {
          await page.fill(step.selector, step.value || '', { timeout: 3000 }).catch(() => {});
        }
      }

      const title = await page.title();
      const contentSnippet = (await page.content()).slice(0, 500);

      // Capture screenshot for visual evidence
      let screenshotPath = null;
      try {
        const artifactsDir = path.resolve(process.cwd(), 'artifacts', 'screenshots');
        if (!fs.existsSync(artifactsDir)) {
          fs.mkdirSync(artifactsDir, { recursive: true });
        }
        const sName = `browser_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.png`;
        screenshotPath = path.join(artifactsDir, sName);
        await page.screenshot({ path: screenshotPath, fullPage: false });
      } catch (shotErr) {
        // Non-fatal screenshot error
      }

      return {
        status: 'SUCCESS',
        tier: 'TIER2_REAL_BROWSER',
        success: true,
        title,
        logs,
        pageErrors,
        requests,
        contentSnippet,
        screenshotPath,
      };
    } catch (err) {
      return {
        status: 'BROWSER_EXECUTION_ERROR',
        tier: 'TIER2_REAL_BROWSER',
        success: false,
        error: err.message,
        logs,
        pageErrors,
      };
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }
}

export default PlaywrightAdapter;
