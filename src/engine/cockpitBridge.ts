/**
 * Fedora Cockpit Bridge (base1/cockpit.js)
 *
 * When running inside Fedora Cockpit, HTTP requests to bitcoind and LAN Bitaxe
 * miners are routed through `cockpit.http()` directly from the headless server,
 * eliminating browser CORS, mixed-content HTTPS/HTTP blocks, and remote-subnet
 * reachability issues.
 *
 * Also exposes systemd service control (`bitcoind`, `ckpool-solo`), LAN IP
 * discovery, and config file deployment via `cockpit.spawn()` / `cockpit.file()`.
 *
 * Gracefully degrades to `false` / `null` when running standalone in `vite dev`.
 */

export interface CockpitHttpPromise extends Promise<string> {
  close?: (reason?: string) => void;
  response?: (cb: (status: number, headers: Record<string, string>) => void) => CockpitHttpPromise;
}

export interface CockpitHttpClient {
  request: (options: {
    method: string;
    path: string;
    body?: string;
    headers?: Record<string, string>;
  }) => CockpitHttpPromise;
}

export interface CockpitFileHandle {
  replace: (content: string) => Promise<string>;
  read: () => Promise<string | null>;
  close?: () => void;
}

export interface CockpitApi {
  http?: (
    port: number,
    options?: {
      address?: string;
      tls?: Record<string, unknown>;
    },
  ) => CockpitHttpClient;
  spawn?: (
    args: string[],
    options?: {
      superuser?: 'try' | 'require';
      err?: 'out' | 'ignore' | 'message';
      directory?: string;
    },
  ) => Promise<string>;
  file?: (
    path: string,
    options?: {
      superuser?: 'try' | 'require';
    },
  ) => CockpitFileHandle;
}

declare global {
  interface Window {
    cockpit?: CockpitApi;
  }
}

export function isCockpitEnvironment(): boolean {
  return typeof window !== 'undefined' && typeof window.cockpit?.http === 'function';
}

export interface BridgeHttpRequestOptions {
  protocol?: 'http' | 'https';
  host: string;
  port: number;
  path: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface BridgeHttpResponse {
  status: number;
  body: string;
}

/**
 * Executes an HTTP request through Cockpit's server-side HTTP bridge if inside
 * Cockpit, or falls back to browser `fetch()` when running standalone.
 */
export async function bridgeHttpRequest(opts: BridgeHttpRequestOptions): Promise<BridgeHttpResponse> {
  const protocol = opts.protocol ?? 'http';
  const host = opts.host.trim() || '127.0.0.1';
  const port = opts.port;
  const path = opts.path.startsWith('/') ? opts.path : `/${opts.path}`;
  const method = opts.method ?? 'GET';
  const timeoutMs = opts.timeoutMs ?? 5000;

  if (isCockpitEnvironment() && window.cockpit?.http) {
    const client = window.cockpit.http(port, {
      address: host,
      ...(protocol === 'https' ? { tls: {} } : {}),
    });

    return await new Promise<BridgeHttpResponse>((resolve, reject) => {
      let settled = false;
      let responseStatus = 200;

      const req = client.request({
        method,
        path,
        headers: opts.headers ?? {},
        ...(opts.body !== undefined ? { body: opts.body } : {}),
      });

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            req.close?.('timeout');
          } catch {
            // Ignore close errors
          }
          reject(new Error(`Timed out connecting to ${protocol}://${host}:${port}${path}`));
        }
      }, timeoutMs);

      req.response?.((status) => {
        responseStatus = status;
      });

      req.then(
        (data) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve({ status: responseStatus, body: typeof data === 'string' ? data : String(data ?? '') });
        },
        (err: unknown) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          const msg =
            typeof err === 'object' && err !== null && 'message' in err
              ? String((err as { message: unknown }).message)
              : typeof err === 'string'
                ? err
                : `Cockpit HTTP error reaching ${host}:${port}`;
          const status =
            typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
              ? ((err as { status: number }).status)
              : 0;
          if (status >= 400) {
            resolve({ status, body: msg });
          } else {
            reject(new Error(msg));
          }
        },
      );
    });
  }

  // Standalone browser fallback
  const url = `${protocol}://${host}:${port}${path}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(url, {
      method,
      headers: opts.headers,
      body: opts.body,
      signal: controller.signal,
    });
    const text = await resp.text();
    return { status: resp.status, body: text };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Timed out connecting to ${url}`);
    }
    if (err instanceof TypeError) {
      throw new Error(
        `Cannot reach ${url}. Verify bitcoind/Bitaxe is reachable from this browser or open VkHash inside Fedora Cockpit.`,
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export type SystemdUnitState = 'active' | 'inactive' | 'failed' | 'activating' | 'unknown' | 'unavailable';

export async function getSystemdUnitStatus(unit: string): Promise<SystemdUnitState> {
  if (!window.cockpit?.spawn) return 'unavailable';
  try {
    const out = await window.cockpit.spawn(['systemctl', 'is-active', unit], { err: 'ignore' });
    const trimmed = out.trim();
    if (
      trimmed === 'active' ||
      trimmed === 'inactive' ||
      trimmed === 'failed' ||
      trimmed === 'activating'
    ) {
      return trimmed;
    }
    return 'unknown';
  } catch {
    return 'inactive';
  }
}

export async function controlSystemdUnit(
  unit: string,
  action: 'start' | 'stop' | 'restart' | 'enable',
): Promise<{ ok: boolean; message: string }> {
  if (!window.cockpit?.spawn) {
    return { ok: false, message: 'Cockpit spawn API is unavailable outside Cockpit.' };
  }
  try {
    await window.cockpit.spawn(['systemctl', action, unit], {
      superuser: 'try',
      err: 'message',
    });
    return { ok: true, message: `systemctl ${action} ${unit} succeeded.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to ${action} ${unit}.`,
    };
  }
}

export async function detectServerLanIps(): Promise<string[]> {
  if (!window.cockpit?.spawn) return [];
  try {
    const out = await window.cockpit.spawn(['hostname', '-I'], { err: 'ignore' });
    return out
      .trim()
      .split(/\s+/)
      .filter((ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && !ip.startsWith('127.'));
  } catch {
    return [];
  }
}

export async function writeServerFile(
  path: string,
  content: string,
): Promise<{ ok: boolean; message: string }> {
  if (!window.cockpit?.file) {
    return { ok: false, message: 'Cockpit file API is unavailable outside Cockpit.' };
  }
  const handle = window.cockpit.file(path, { superuser: 'try' });
  try {
    await handle.replace(content);
    return { ok: true, message: `Wrote ${path} on the Fedora server.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to write ${path}.`,
    };
  } finally {
    handle.close?.();
  }
}
