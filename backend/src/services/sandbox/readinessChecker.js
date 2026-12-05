import http from 'http';
import net from 'net';

/**
 * Universal Readiness Checker & Communication Gateway
 * Probes process readiness and manages generic interaction across HTTP, STDIN, and DOM.
 */
export class ReadinessChecker {
  /**
   * Waits for a process or network port to become ready.
   * @param {object} params
   * @param {string} params.strategy - 'HTTP_PROBE' | 'PROCESS_HEALTH' | 'IMMEDIATE'
   * @param {number|string} params.port - Target network port
   * @param {object} params.childProcess - Spawned child process
   * @param {number} params.timeoutMs - Maximum probe duration
   * @returns {Promise<boolean>}
   */
  static async waitForReadiness({
    strategy = 'PROCESS_HEALTH',
    port = null,
    childProcess = null,
    timeoutMs = 15000,
  }) {
    if (strategy === 'IMMEDIATE') {
      return true;
    }

    const startTime = Date.now();
    const intervalMs = 250;

    if (strategy === 'HTTP_PROBE' && port) {
      const portNum = parseInt(port, 10);
      while (Date.now() - startTime < timeoutMs) {
        // If child process died early, stop probing
        if (childProcess && childProcess.exitCode !== null) {
          return false;
        }

        const isPortOpen = await this._probeTcpPort('127.0.0.1', portNum, 300);
        if (isPortOpen) {
          return true;
        }

        await new Promise(r => setTimeout(r, intervalMs));
      }
      return false;
    }

    if (strategy === 'PROCESS_HEALTH') {
      if (!childProcess) return false;
      // Wait for brief process stabilization window (300ms) to verify the process did not crash immediately
      const stabilizationMs = Math.min(timeoutMs, 400);
      const pollInterval = 50;
      let elapsed = 0;
      while (elapsed < stabilizationMs) {
        if (childProcess.exitCode !== null) {
          // Process exited immediately during startup
          return false;
        }
        await new Promise(r => setTimeout(r, pollInterval));
        elapsed += pollInterval;
      }
      return childProcess.exitCode === null;
    }

    return true;
  }

  /**
   * Tests if a TCP port is open and accepting connections.
   */
  static _probeTcpPort(host, port, timeoutMs = 500) {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(timeoutMs);

      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });

      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });

      socket.on('error', () => {
        socket.destroy();
        resolve(false);
      });

      socket.connect(port, host);
    });
  }

  /**
   * Sends an HTTP payload to a running agent service.
   */
  static async sendHttpRequest({
    port,
    path: reqPath = '/',
    method = 'POST',
    payload = {},
    headers = {},
    timeoutMs = 10000,
  }) {
    return new Promise((resolve, reject) => {
      const postData = typeof payload === 'string' ? payload : JSON.stringify(payload);
      const reqHeaders = {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'Accept': 'application/json, text/plain, */*',
        ...headers,
      };

      const req = http.request({
        hostname: '127.0.0.1',
        port: parseInt(port, 10),
        path: reqPath,
        method,
        headers: reqHeaders,
        timeout: timeoutMs,
      }, (res) => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body,
          });
        });
      });

      req.on('error', (err) => {
        reject(err);
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('HTTP request timed out'));
      });

      if (method !== 'GET' && method !== 'HEAD') {
        req.write(postData);
      }
      req.end();
    });
  }
}

export default ReadinessChecker;
