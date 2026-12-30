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

export interface CockpitSpawnPromise extends Promise<string> {
  stream?: (cb: (data: string) => void) => CockpitSpawnPromise;
  close?: (reason?: string) => void;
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
  ) => CockpitSpawnPromise;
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

  if (isCockpitEnvironment()) {
    const isLocalhost = host === '127.0.0.1' || host === 'localhost' || host === '::1';

    if (!isLocalhost && window.cockpit?.spawn) {
      const url = `${protocol}://${host}:${port}${path}`;
      const args = [
        'curl',
        '-sS',
        '--max-time',
        String(Math.max(1, Math.ceil(timeoutMs / 1000))),
        '-X',
        method,
        '-w',
        '\n%{http_code}',
      ];
      if (opts.headers) {
        for (const [k, v] of Object.entries(opts.headers)) {
          args.push('-H', `${k}: ${v}`);
        }
      }
      if (opts.body !== undefined) {
        args.push('--data-raw', opts.body);
      }
      args.push(url);

      const raw = await window.cockpit.spawn(args, { err: 'message' });
      const lastNewline = raw.lastIndexOf('\n');
      if (lastNewline === -1) {
        return { status: 200, body: raw };
      }
      const statusStr = raw.slice(lastNewline + 1).trim();
      const body = raw.slice(0, lastNewline);
      const status = /^\d+$/.test(statusStr) ? Number(statusStr) : 200;
      return { status, body };
    }

    if (window.cockpit?.http) {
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

export interface ServerProvisioningStatus {
  bitcoindInstalled: boolean;
  ckpoolInstalled: boolean;
  bitcoinConfExists: boolean;
  bitcoindService: SystemdUnitState;
  ckpoolService: SystemdUnitState;
}

export async function checkServerProvisioningStatus(): Promise<ServerProvisioningStatus> {
  if (!window.cockpit?.spawn) {
    return {
      bitcoindInstalled: false,
      ckpoolInstalled: false,
      bitcoinConfExists: false,
      bitcoindService: 'unavailable',
      ckpoolService: 'unavailable',
    };
  }

  const checkCmd = async (cmd: string): Promise<boolean> => {
    try {
      const out = await window.cockpit!.spawn!(['bash', '-c', cmd], { err: 'ignore' });
      return out.trim() === 'yes';
    } catch {
      return false;
    }
  };

  const [bitcoindInstalled, ckpoolInstalled, bitcoinConfExists, bitcoindService, ckpoolService] =
    await Promise.all([
      checkCmd('(command -v bitcoind >/dev/null 2>&1 || test -x /usr/local/bin/bitcoind) && echo yes || echo no'),
      checkCmd('(command -v ckpool >/dev/null 2>&1 || test -x /usr/local/bin/ckpool) && echo yes || echo no'),
      checkCmd('test -f /etc/bitcoin/bitcoin.conf && echo yes || echo no'),
      getSystemdUnitStatus('bitcoind.service'),
      getSystemdUnitStatus('ckpool-solo.service'),
    ]);

  return {
    bitcoindInstalled,
    ckpoolInstalled,
    bitcoinConfExists,
    bitcoindService,
    ckpoolService,
  };
}

export async function readBitcoinConfCredentials(): Promise<{
  rpcUser?: string;
  rpcPassword?: string;
  port?: number;
} | null> {
  if (!window.cockpit?.file) return null;
  const handle = window.cockpit.file('/etc/bitcoin/bitcoin.conf', { superuser: 'try' });
  try {
    const content = await handle.read();
    if (!content) return null;
    const rpcUser = content.match(/^\s*rpcuser\s*=\s*(.+)$/m)?.[1]?.trim();
    const rpcPassword = content.match(/^\s*rpcpassword\s*=\s*(.+)$/m)?.[1]?.trim();
    const portStr = content.match(/^\s*rpcport\s*=\s*(\d+)$/m)?.[1]?.trim();
    return {
      ...(rpcUser ? { rpcUser } : {}),
      ...(rpcPassword ? { rpcPassword } : {}),
      ...(portStr ? { port: Number(portStr) } : {}),
    };
  } catch {
    return null;
  } finally {
    handle.close?.();
  }
}

export function generateRandomRpcPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ProvisionStackOptions {
  rpcUser: string;
  rpcPassword: string;
  rpcPort: number;
  stratumPort: number;
  prunedMb: number;
  network: 'mainnet' | 'testnet' | 'regtest';
  payoutAddress: string;
}

export async function provisionAndStartMiningStack(
  opts: ProvisionStackOptions,
  onLog: (chunk: string) => void,
): Promise<{ ok: boolean; message: string }> {
  if (!window.cockpit?.spawn) {
    return { ok: false, message: 'Cockpit spawn API is unavailable outside Cockpit.' };
  }

  const isFullNode = opts.prunedMb === 0;
  const netSection = opts.network === 'testnet' ? 'test' : opts.network === 'regtest' ? 'regtest' : 'main';
  const pruneLine = isFullNode
    ? 'txindex=1'
    : `txindex=0\nprune=${Math.max(550, Math.round(opts.prunedMb))}`;

  const script = `
set -euo pipefail
export PATH="/usr/local/bin:$PATH"

echo "==> [1/6] Checking Fedora build & runtime dependencies..."
MISSING_PKGS=""
for pkg in git gcc gcc-c++ make autoconf automake libtool pkgconf-pkg-config yasm zeromq-devel curl tar gzip; do
  if ! rpm -q "$pkg" >/dev/null 2>&1; then
    MISSING_PKGS="$MISSING_PKGS $pkg"
  fi
done
if [ -n "$MISSING_PKGS" ]; then
  echo "Installing:$MISSING_PKGS"
  dnf install -y $MISSING_PKGS
else
  echo "All required packages are already installed."
fi

echo "==> [2/6] Checking Bitcoin Core (bitcoind)..."
if command -v bitcoind >/dev/null 2>&1 || [ -x /usr/local/bin/bitcoind ]; then
  echo "bitcoind already installed: $(command -v bitcoind || echo /usr/local/bin/bitcoind)"
else
  BTC_VER="28.1"
  ARCH="$(uname -m)"
  if [ "$ARCH" = "x86_64" ]; then
    BTC_ARCH="x86_64-linux-gnu"
  elif [ "$ARCH" = "aarch64" ]; then
    BTC_ARCH="aarch64-linux-gnu"
  else
    echo "Unsupported architecture: $ARCH" >&2
    exit 1
  fi
  echo "Downloading Bitcoin Core $BTC_VER ($BTC_ARCH)..."
  cd /tmp
  curl -fLO "https://bitcoincore.org/bin/bitcoin-core-\${BTC_VER}/bitcoin-\${BTC_VER}-\${BTC_ARCH}.tar.gz"
  tar -xzf "bitcoin-\${BTC_VER}-\${BTC_ARCH}.tar.gz"
  install -m 0755 -o root -g root -t /usr/local/bin "bitcoin-\${BTC_VER}/bin/"*
  rm -rf "bitcoin-\${BTC_VER}" "bitcoin-\${BTC_VER}-\${BTC_ARCH}.tar.gz"
  echo "Installed Bitcoin Core $BTC_VER to /usr/local/bin"
fi

echo "==> [3/6] Checking CKPool Solo (ckpool)..."
if command -v ckpool >/dev/null 2>&1 || [ -x /usr/local/bin/ckpool ]; then
  echo "ckpool already installed: $(command -v ckpool || echo /usr/local/bin/ckpool)"
else
  echo "Cloning and building ckpool-solo..."
  rm -rf /tmp/ckpool-solo-build
  git clone --depth 1 https://bitbucket.org/ckolivas/ckpool.git /tmp/ckpool-solo-build
  cd /tmp/ckpool-solo-build
  ./autogen.sh
  ./configure --without-ckdb
  make -j"$(nproc)"
  make install
  cd /tmp
  rm -rf /tmp/ckpool-solo-build
  echo "Installed ckpool to /usr/local/bin"
fi

echo "==> [4/6] Writing /etc/bitcoin/bitcoin.conf & /etc/ckpool/ckpool.conf..."
mkdir -p /etc/bitcoin /var/lib/bitcoind /etc/ckpool /var/lib/ckpool/logs

cat > /etc/bitcoin/bitcoin.conf << 'BTCEOF'
server=1
datadir=/var/lib/bitcoind
${pruneLine}
dbcache=2048
maxconnections=40
listen=1
zmqpubhashblock=tcp://127.0.0.1:28332
rpcuser=${opts.rpcUser}
rpcpassword=${opts.rpcPassword}

[${netSection}]
rpcport=${opts.rpcPort}
rpcbind=127.0.0.1
rpcallowip=127.0.0.1
rpcallowip=192.168.0.0/16
rpcallowip=10.0.0.0/8
BTCEOF
chmod 600 /etc/bitcoin/bitcoin.conf

cat > /etc/ckpool/ckpool.conf << 'CKEOF'
{
  "btcd": [
    {
      "url": "127.0.0.1:${opts.rpcPort}",
      "auth": "${opts.rpcUser}",
      "pass": "${opts.rpcPassword}",
      "notify": true
    }
  ],
  "btcaddress": "${opts.payoutAddress}",
  "btcsig": "/VkHash-Fedora/",
  "blockpoll": 100,
  "donation": 0.0,
  "nonce1length": 4,
  "nonce2length": 8,
  "update_interval": 30,
  "version_mask": "1fffe000",
  "serverurl": ["0.0.0.0:${opts.stratumPort}"],
  "mindiff": 512,
  "startdiff": 1000,
  "maxdiff": 0,
  "logdir": "/var/lib/ckpool/logs"
}
CKEOF
chmod 600 /etc/ckpool/ckpool.conf

echo "==> [5/6] Installing systemd units & opening firewall ports..."
cat > /etc/systemd/system/bitcoind.service << 'SVCEOF'
[Unit]
Description=Bitcoin Core Daemon (VkHash)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/bitcoind -daemon=0 -conf=/etc/bitcoin/bitcoin.conf -datadir=/var/lib/bitcoind
ExecStop=/usr/local/bin/bitcoin-cli -conf=/etc/bitcoin/bitcoin.conf -datadir=/var/lib/bitcoind stop
Restart=on-failure
RestartSec=15
TimeoutStartSec=120
TimeoutStopSec=600

[Install]
WantedBy=multi-user.target
SVCEOF

cat > /etc/systemd/system/ckpool-solo.service << 'CKSVCEOF'
[Unit]
Description=CKPool Solo Stratum Server (VkHash)
After=bitcoind.service
Requires=bitcoind.service

[Service]
Type=simple
WorkingDirectory=/var/lib/ckpool
ExecStart=/usr/local/bin/ckpool -B -c /etc/ckpool/ckpool.conf
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
CKSVCEOF

if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
  firewall-cmd --permanent --add-port=${opts.stratumPort}/tcp >/dev/null || true
  firewall-cmd --permanent --add-port=8333/tcp >/dev/null || true
  firewall-cmd --reload >/dev/null || true
  echo "Opened firewalld ports ${opts.stratumPort}/tcp (Stratum) and 8333/tcp (Bitcoin P2P)."
fi

echo "==> [6/6] Enabling and starting bitcoind & ckpool-solo..."
systemctl daemon-reload
systemctl enable bitcoind.service ckpool-solo.service
systemctl restart bitcoind.service

echo "Waiting for bitcoind RPC on 127.0.0.1:${opts.rpcPort}..."
for i in $(seq 1 25); do
  if /usr/local/bin/bitcoin-cli -conf=/etc/bitcoin/bitcoin.conf -datadir=/var/lib/bitcoind getblockchaininfo >/dev/null 2>&1; then
    echo "bitcoind RPC is ready!"
    break
  fi
  sleep 1
done

systemctl restart ckpool-solo.service
echo "Done! bitcoind and ckpool-solo are running."
`;

  try {
    const proc = window.cockpit.spawn(['bash', '-c', script], {
      superuser: 'require',
      err: 'out',
    });
    proc.stream?.((chunk) => {
      onLog(chunk);
    });
    await proc;
    return { ok: true, message: 'Bitcoin Core & CKPool Solo Stratum are installed and running!' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Provisioning failed. Check logs above.',
    };
  }
}

export async function updateCkpoolPayoutAddress(opts: {
  rpcUser: string;
  rpcPassword: string;
  rpcPort: number;
  stratumPort: number;
  payoutAddress: string;
}): Promise<{ ok: boolean; message: string }> {
  if (!window.cockpit?.spawn) {
    return { ok: false, message: 'Cockpit spawn API is unavailable outside Cockpit.' };
  }
  const conf = JSON.stringify(
    {
      btcd: [
        {
          url: `127.0.0.1:${opts.rpcPort}`,
          auth: opts.rpcUser,
          pass: opts.rpcPassword,
          notify: true,
        },
      ],
      btcaddress: opts.payoutAddress,
      btcsig: '/VkHash-Fedora/',
      blockpoll: 100,
      donation: 0.0,
      nonce1length: 4,
      nonce2length: 8,
      update_interval: 30,
      version_mask: '1fffe000',
      serverurl: [`0.0.0.0:${opts.stratumPort}`],
      mindiff: 512,
      startdiff: 1000,
      maxdiff: 0,
      logdir: '/var/lib/ckpool/logs',
    },
    null,
    2,
  );
  const res = await writeServerFile('/etc/ckpool/ckpool.conf', `${conf}\n`);
  if (!res.ok) return res;
  return await controlSystemdUnit('ckpool-solo.service', 'restart');
}
