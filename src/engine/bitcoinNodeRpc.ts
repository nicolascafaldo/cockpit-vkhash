/**
 * Local Bitcoin Core (bitcoind) JSON-RPC 1.1 client, address validation,
 * bitcoin.conf generator, and Bitaxe AxeOS LAN HTTP poller.
 * Strictly communicates only with user-specified local/LAN endpoints.
 */

import type { BitcoinNetwork } from './bitcoinWallet';
import { bridgeHttpRequest } from './cockpitBridge';

export interface NodeRpcConfig {
  protocol: 'http' | 'https';
  host: string;
  port: number;
  rpcUser: string;
  rpcPassword: string;
  walletName: string;
  network: BitcoinNetwork;
  prunedMb: number;
  stratumPort: number;
}

export const DEFAULT_NODE_RPC_CONFIG: NodeRpcConfig = {
  protocol: 'http',
  host: '127.0.0.1',
  port: 8332,
  rpcUser: 'vkhash',
  rpcPassword: '',
  walletName: '',
  network: 'mainnet',
  prunedMb: 10000,
  stratumPort: 3333,
};

export interface BlockchainInfo {
  chain: string;
  blocks: number;
  headers: number;
  bestblockhash: string;
  difficulty: number;
  verificationprogress: number;
  initialblockdownload: boolean;
  size_on_disk: number;
  pruned: boolean;
  pruneheight?: number;
}

export interface NetworkInfo {
  version: number;
  subversion: string;
  connections: number;
  connections_in?: number;
  connections_out?: number;
  networkactive: boolean;
  relayfee: number;
}

export interface MempoolInfo {
  loaded: boolean;
  size: number;
  bytes: number;
  usage: number;
  mempoolminfee: number;
}

export interface MiningInfo {
  blocks: number;
  difficulty: number;
  networkhashps: number;
  pooledtx: number;
  chain: string;
}

export interface NodeWalletBalances {
  mine: {
    trusted: number;
    untrusted_pending: number;
    immature: number;
  };
}

export interface NodeTransactionItem {
  txid: string;
  category: 'receive' | 'send' | 'generate' | 'immature';
  address: string;
  amount: number;
  fee?: number;
  confirmations: number;
  time: number;
  label?: string;
}

export interface NodeSnapshot {
  connected: boolean;
  lastSyncedAt: string | null;
  error: string | null;
  blockchain: BlockchainInfo | null;
  network: NetworkInfo | null;
  mempool: MempoolInfo | null;
  mining: MiningInfo | null;
  balances: NodeWalletBalances | null;
  transactions: NodeTransactionItem[];
}

export type BitaxeEdition = 'white-602' | 'black-602';

export interface BitaxeDevice {
  id: string;
  name: string;
  edition?: BitaxeEdition;
  host: string;
  lastSeenAt: string | null;
  online: boolean;
  error: string | null;
  hashRateGh: number | null;
  tempC: number | null;
  vrTempC: number | null;
  powerW: number | null;
  voltageMv: number | null;
  fanRpm: number | null;
  bestDiff: string | null;
  stratumUrl: string | null;
  stratumUser: string | null;
  firmware: string | null;
}

export function createDefaultSixBitaxeFleet(): BitaxeDevice[] {
  const entries: Array<{ id: string; name: string; edition: BitaxeEdition; host: string }> = [
    { id: 'bx_w1', name: 'bitaxe-w1', edition: 'white-602', host: '192.168.1.101' },
    { id: 'bx_w2', name: 'bitaxe-w2', edition: 'white-602', host: '192.168.1.102' },
    { id: 'bx_w3', name: 'bitaxe-w3', edition: 'white-602', host: '192.168.1.103' },
    { id: 'bx_b1', name: 'bitaxe-b1', edition: 'black-602', host: '192.168.1.104' },
    { id: 'bx_b2', name: 'bitaxe-b2', edition: 'black-602', host: '192.168.1.105' },
    { id: 'bx_b3', name: 'bitaxe-b3', edition: 'black-602', host: '192.168.1.106' },
  ];
  return entries.map((e) => ({
    ...e,
    lastSeenAt: null,
    online: false,
    error: null,
    hashRateGh: null,
    tempC: null,
    vrTempC: null,
    powerW: null,
    voltageMv: null,
    fanRpm: null,
    bestDiff: null,
    stratumUrl: null,
    stratumUser: null,
    firmware: null,
  }));
}

export function getRpcEndpointUrl(cfg: NodeRpcConfig): string {
  const host = cfg.host.trim() || '127.0.0.1';
  const base = `${cfg.protocol}://${host}:${cfg.port}`;
  if (cfg.walletName.trim()) {
    return `${base}/wallet/${encodeURIComponent(cfg.walletName.trim())}`;
  }
  return base;
}

export async function callBitcoinRpc<T = unknown>(
  cfg: NodeRpcConfig,
  method: string,
  params: unknown[] = [],
  timeoutMs = 5000,
): Promise<T> {
  const host = cfg.host.trim() || '127.0.0.1';
  const path = cfg.walletName.trim()
    ? `/wallet/${encodeURIComponent(cfg.walletName.trim())}`
    : '/';

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.rpcUser || cfg.rpcPassword) {
    headers.Authorization = `Basic ${btoa(`${cfg.rpcUser}:${cfg.rpcPassword}`)}`;
  }

  const response = await bridgeHttpRequest({
    protocol: cfg.protocol,
    host,
    port: cfg.port,
    path,
    method: 'POST',
    headers,
    timeoutMs,
    body: JSON.stringify({
      jsonrpc: '1.0',
      id: `vkhash_${Date.now()}`,
      method,
      params,
    }),
  });

  if (response.status >= 400) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = JSON.parse(response.body) as { error?: { message?: string } };
      if (errJson.error?.message) detail = errJson.error.message;
    } catch {
      if (response.body) detail = `${detail}: ${response.body.slice(0, 160)}`;
    }
    throw new Error(detail);
  }

  const data = JSON.parse(response.body) as {
    result?: T;
    error?: { code?: number; message?: string } | null;
  };
  if (data.error) {
    throw new Error(data.error.message || `RPC error ${data.error.code ?? ''}`);
  }
  return data.result as T;
}

export async function fetchFullNodeSnapshot(cfg: NodeRpcConfig): Promise<NodeSnapshot> {
  try {
    const [blockchain, network, mempool, mining] = await Promise.all([
      callBitcoinRpc<BlockchainInfo>(cfg, 'getblockchaininfo'),
      callBitcoinRpc<NetworkInfo>(cfg, 'getnetworkinfo'),
      callBitcoinRpc<MempoolInfo>(cfg, 'getmempoolinfo'),
      callBitcoinRpc<MiningInfo>(cfg, 'getmininginfo'),
    ]);

    let balances: NodeWalletBalances | null = null;
    let transactions: NodeTransactionItem[] = [];

    try {
      balances = await callBitcoinRpc<NodeWalletBalances>(cfg, 'getbalances');
    } catch {
      // Node may not have a wallet loaded
    }

    try {
      const rawTxs = await callBitcoinRpc<NodeTransactionItem[]>(cfg, 'listtransactions', ['*', 50, 0, true]);
      if (Array.isArray(rawTxs)) {
        transactions = [...rawTxs].reverse();
      }
    } catch {
      // Node may not have a wallet loaded
    }

    return {
      connected: true,
      lastSyncedAt: new Date().toISOString(),
      error: null,
      blockchain,
      network,
      mempool,
      mining,
      balances,
      transactions,
    };
  } catch (err) {
    return {
      connected: false,
      lastSyncedAt: null,
      error: err instanceof Error ? err.message : 'Unable to reach local bitcoind RPC',
      blockchain: null,
      network: null,
      mempool: null,
      mining: null,
      balances: null,
      transactions: [],
    };
  }
}

function parseHostAndPort(rawHost: string, defaultPort = 80): { host: string; port: number } {
  const clean = rawHost.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const parts = clean.split(':');
  if (parts.length === 2 && /^\d+$/.test(parts[1])) {
    return { host: parts[0], port: Number(parts[1]) };
  }
  return { host: clean, port: defaultPort };
}

export async function pollBitaxeDevice(device: BitaxeDevice, timeoutMs = 4000): Promise<BitaxeDevice> {
  const { host, port } = parseHostAndPort(device.host, 80);

  try {
    const resp = await bridgeHttpRequest({
      protocol: 'http',
      host,
      port,
      path: '/api/system/info',
      method: 'GET',
      timeoutMs,
    });
    if (resp.status >= 400) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const info = JSON.parse(resp.body) as Record<string, unknown>;
    return {
      ...device,
      online: true,
      error: null,
      lastSeenAt: new Date().toISOString(),
      hashRateGh: typeof info.hashRate === 'number' ? info.hashRate : null,
      tempC: typeof info.temp === 'number' ? info.temp : null,
      vrTempC: typeof info.vrTemp === 'number' ? info.vrTemp : null,
      powerW: typeof info.power === 'number' ? info.power : null,
      voltageMv: typeof info.coreVoltageActual === 'number' ? info.coreVoltageActual : null,
      fanRpm: typeof info.fanrpm === 'number' ? info.fanrpm : null,
      bestDiff: typeof info.bestDiff === 'string' || typeof info.bestDiff === 'number' ? String(info.bestDiff) : null,
      stratumUrl: typeof info.stratumURL === 'string' ? info.stratumURL : null,
      stratumUser: typeof info.stratumUser === 'string' ? info.stratumUser : null,
      firmware: typeof info.version === 'string' ? info.version : null,
    };
  } catch (err) {
    return {
      ...device,
      online: false,
      error:
        err instanceof Error && /timed out/i.test(err.message)
          ? 'Timed out'
          : err instanceof Error
            ? err.message
            : 'Unreachable on LAN',
    };
  }
}

export function validateBitcoinAddress(
  address: string,
  network?: BitcoinNetwork,
): { valid: boolean; type: string | null; reason?: string } {
  const trimmed = address.trim();
  if (!trimmed) return { valid: false, type: null, reason: 'Enter a Bitcoin address' };

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('bc1q') || lower.startsWith('tb1q') || lower.startsWith('bcrt1q')) {
    if (network === 'mainnet' && !lower.startsWith('bc1q')) {
      return { valid: false, type: null, reason: 'Expected mainnet bc1q... address' };
    }
    if (network === 'testnet' && !lower.startsWith('tb1q')) {
      return { valid: false, type: null, reason: 'Expected testnet tb1q... address' };
    }
    if (network === 'regtest' && !lower.startsWith('bcrt1q')) {
      return { valid: false, type: null, reason: 'Expected regtest bcrt1q... address' };
    }
    const validChars = /^[a-z0-9]{26,74}$/.test(lower);
    return validChars
      ? { valid: true, type: 'Native SegWit (P2WPKH)' }
      : { valid: false, type: null, reason: 'Invalid Bech32 characters or length' };
  }

  if (lower.startsWith('bc1p') || lower.startsWith('tb1p') || lower.startsWith('bcrt1p')) {
    const validChars = /^[a-z0-9]{42,74}$/.test(lower);
    return validChars
      ? { valid: true, type: 'Taproot (P2TR)' }
      : { valid: false, type: null, reason: 'Invalid Taproot Bech32m format' };
  }

  if (/^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(trimmed)) {
    if (network && network !== 'mainnet') {
      return { valid: false, type: null, reason: 'Mainnet Base58 address on non-mainnet network' };
    }
    return { valid: true, type: trimmed.startsWith('3') ? 'Nested SegWit (P2SH)' : 'Legacy (P2PKH)' };
  }

  if (/^[mn2][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(trimmed)) {
    if (network === 'mainnet') {
      return { valid: false, type: null, reason: 'Testnet address on mainnet' };
    }
    return { valid: true, type: 'Testnet Base58' };
  }

  return { valid: false, type: null, reason: 'Unrecognized Bitcoin address format' };
}

export function generateBitcoinConf(cfg: NodeRpcConfig, payoutAddress?: string | null): string {
  const netSection = cfg.network === 'testnet' ? '[test]\n' : cfg.network === 'regtest' ? '[regtest]\n' : '[main]\n';
  const isFullNode = cfg.prunedMb === 0;
  const lines = [
    '# VkHash Native Linux Bitcoin Core Configuration (ThinkCentre M910q)',
    '# Place at ~/.bitcoin/bitcoin.conf (or /etc/bitcoin/bitcoin.conf) and restart bitcoind',
    '',
    'server=1',
    'daemon=1',
    isFullNode ? 'txindex=1' : 'txindex=0',
    ...(isFullNode ? ['# Full unpruned blockchain (requires ~700 GB+ SSD)'] : [`prune=${Math.max(550, Math.round(cfg.prunedMb))}`]),
    'dbcache=2048',
    'maxconnections=40',
    'listen=1',
    'zmqpubhashblock=tcp://127.0.0.1:28332',
    '',
    '# Local RPC access (replace rpcpassword with a strong random secret or rpcauth)',
    `rpcuser=${cfg.rpcUser.trim() || 'vkhash'}`,
    `rpcpassword=${cfg.rpcPassword.trim() || 'CHANGE_ME_LOCAL_STRONG_SECRET'}`,
    '',
    netSection.trimEnd(),
    `rpcport=${cfg.port}`,
    'rpcbind=127.0.0.1',
    'rpcallowip=127.0.0.1',
    'rpcallowip=192.168.0.0/16',
    'rpcallowip=10.0.0.0/8',
    '',
    '# Native Solo Stratum (ckpool-solo) connects locally to 127.0.0.1:' + cfg.port,
    `# Active coinbase payout address: ${payoutAddress || '(create or select a wallet in VkHash)'}`,
  ];
  return lines.join('\n') + '\n';
}

export async function pushStratumConfigToBitaxe(
  host: string,
  stratumHost: string,
  stratumPort: number,
  stratumUser: string,
  stratumPassword = 'x',
): Promise<{ ok: boolean; message: string }> {
  const parsed = parseHostAndPort(host, 80);

  try {
    const resp = await bridgeHttpRequest({
      protocol: 'http',
      host: parsed.host,
      port: parsed.port,
      path: '/api/system',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      timeoutMs: 5000,
      body: JSON.stringify({
        stratumURL: stratumHost.trim(),
        stratumPort,
        stratumUser: stratumUser.trim(),
        stratumPassword,
      }),
    });
    if (resp.status >= 400) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return {
      ok: true,
      message: `Updated ${parsed.host} to mine at ${stratumHost}:${stratumPort}. Restart the Bitaxe in AxeOS if it does not reconnect automatically.`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error && /timed out/i.test(err.message)
          ? `Timed out sending config to ${parsed.host}`
          : `Could not reach http://${parsed.host}/api/system. Copy the Stratum URL & Worker string above into AxeOS manually.`,
    };
  }
}

export async function restartBitaxeDevice(host: string): Promise<{ ok: boolean; message: string }> {
  const parsed = parseHostAndPort(host, 80);
  try {
    const resp = await bridgeHttpRequest({
      protocol: 'http',
      host: parsed.host,
      port: parsed.port,
      path: '/api/system/restart',
      method: 'POST',
      timeoutMs: 5000,
    });
    if (resp.status >= 400) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return { ok: true, message: `Restarting ${parsed.host}...` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to restart ${parsed.host}`,
    };
  }
}

export function generateNativeLinuxSetupScript(cfg: NodeRpcConfig, payoutAddress?: string | null): string {
  const user = cfg.rpcUser.trim() || 'vkhash';
  const pass = cfg.rpcPassword.trim() || 'CHANGE_ME_LOCAL_STRONG_SECRET';
  const isFullNode = cfg.prunedMb === 0;
  const hostIp = cfg.host.trim() || '127.0.0.1';
  const addr = payoutAddress || '<YOUR_BC1Q_PAYOUT_ADDRESS>';

  return `#!/usr/bin/env bash
# VkHash Headless Fedora Server + Cockpit Plugin Setup (No Docker)
# Installs native Bitcoin Core (bitcoind), native ckpool-solo Stratum server,
# enables Fedora Cockpit, and installs the cockpit-vkhash plugin.
set -euo pipefail

# 1. Install build tools, Node.js, and Cockpit on Fedora
sudo dnf install -y git gcc gcc-c++ make autoconf automake libtool pkgconf-pkg-config \\
  yasm zeromq-devel curl nodejs npm cockpit

# 2. Enable Cockpit web console (port 9090) and open firewall for Cockpit + Stratum
sudo systemctl enable --now cockpit.socket
if command -v firewall-cmd >/dev/null 2>&1; then
  sudo firewall-cmd --permanent --add-service=cockpit
  sudo firewall-cmd --permanent --add-port=${cfg.stratumPort}/tcp
  sudo firewall-cmd --permanent --add-port=8333/tcp
  sudo firewall-cmd --reload
fi

# 3. Install Bitcoin Core (official x86_64 release — verify SHA256SUMS before installing)
BTC_VER="28.1"
cd /tmp
curl -LO "https://bitcoincore.org/bin/bitcoin-core-\${BTC_VER}/bitcoin-\${BTC_VER}-x86_64-linux-gnu.tar.gz"
tar -xzf "bitcoin-\${BTC_VER}-x86_64-linux-gnu.tar.gz"
sudo install -m 0755 -o root -g root -t /usr/local/bin "bitcoin-\${BTC_VER}/bin/"*

# 4. Write ~/.bitcoin/bitcoin.conf (${isFullNode ? 'Full Unpruned Node' : `Pruned ${Math.max(550, Math.round(cfg.prunedMb))} MB`})
mkdir -p "\$HOME/.bitcoin"
cat > "\$HOME/.bitcoin/bitcoin.conf" << 'EOF'
server=1
daemon=1
${isFullNode ? 'txindex=1' : `txindex=0\nprune=${Math.max(550, Math.round(cfg.prunedMb))}`}
dbcache=2048
maxconnections=40
listen=1
zmqpubhashblock=tcp://127.0.0.1:28332
rpcuser=${user}
rpcpassword=${pass}
[${cfg.network === 'testnet' ? 'test' : cfg.network === 'regtest' ? 'regtest' : 'main'}]
rpcport=${cfg.port}
rpcbind=127.0.0.1
rpcallowip=127.0.0.1
EOF
chmod 600 "\$HOME/.bitcoin/bitcoin.conf"

# 5. Build native ckpool-solo (ultra-lightweight C solo Stratum server for Bitaxes)
cd "\$HOME"
git clone https://bitbucket.org/ckolivas/ckpool.git ckpool-solo
cd ckpool-solo
./autogen.sh && ./configure --without-ckdb && make -j"$(nproc)"
sudo make install

mkdir -p "\$HOME/.ckpool"
cat > "\$HOME/.ckpool/ckpool.conf" << 'EOF'
{
  "btcd": [
    {
      "url": "127.0.0.1:${cfg.port}",
      "auth": "${user}",
      "pass": "${pass}",
      "notify": true
    }
  ],
  "btcaddress": "${addr}",
  "btcsig": "/VkHash-Fedora/",
  "blockpoll": 100,
  "donation": 0.0,
  "nonce1length": 4,
  "nonce2length": 8,
  "update_interval": 30,
  "version_mask": "1fffe000",
  "serverurl": ["0.0.0.0:${cfg.stratumPort}"],
  "mindiff": 512,
  "startdiff": 1000,
  "maxdiff": 0,
  "logdir": "logs"
}
EOF

# 6. Build and install cockpit-vkhash plugin into /usr/share/cockpit/vkhash
cd "\$HOME/cockpit-vkhash"
npm install
npm run build
sudo make install

# 7. Start bitcoind & ckpool-solo (or enable via the systemd tab + Cockpit Controls)
bitcoind
# ckpool -B -c "\$HOME/.ckpool/ckpool.conf"
#
# Open Fedora Cockpit from any browser on your LAN:
#   https://${hostIp === '127.0.0.1' ? '<YOUR_FEDORA_LAN_IP>' : hostIp}:9090
# Then click "VkHash Miner & Node" in the Cockpit sidebar.
# Point all Bitaxe miners at:
#   Stratum URL: <YOUR_FEDORA_LAN_IP>  Port: ${cfg.stratumPort}
#   Stratum User: ${addr}.bitaxe-w1
`;
}

export function generateNativeServicesBundle(cfg: NodeRpcConfig): string {
  return `# ------------------------------------------------------------------
# 1. /etc/systemd/system/bitcoind.service
#    Enable: sudo systemctl enable --now bitcoind
# ------------------------------------------------------------------
[Unit]
Description=Bitcoin Core Daemon (VkHash M910q)
After=network-online.target
Wants=network-online.target

[Service]
Type=forking
User=YOUR_LINUX_USER
ExecStart=/usr/local/bin/bitcoind -daemon -conf=/home/YOUR_LINUX_USER/.bitcoin/bitcoin.conf
ExecStop=/usr/local/bin/bitcoin-cli stop
Restart=on-failure
RestartSec=15
TimeoutStartSec=120
TimeoutStopSec=600

[Install]
WantedBy=multi-user.target

# ------------------------------------------------------------------
# 2. /etc/systemd/system/ckpool-solo.service
#    Enable: sudo systemctl enable --now ckpool-solo
# ------------------------------------------------------------------
[Unit]
Description=CKPool Solo Stratum Server for Bitaxe Fleet
After=bitcoind.service
Requires=bitcoind.service

[Service]
Type=simple
User=YOUR_LINUX_USER
WorkingDirectory=/home/YOUR_LINUX_USER/.ckpool
ExecStart=/usr/local/bin/ckpool -B -c /home/YOUR_LINUX_USER/.ckpool/ckpool.conf
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target

# ------------------------------------------------------------------
# 3. /etc/nginx/sites-available/vkhash
#    Enable: sudo ln -sf /etc/nginx/sites-available/vkhash /etc/nginx/sites-enabled/vkhash
#            sudo rm -f /etc/nginx/sites-enabled/default && sudo systemctl reload nginx
#    Serves VkHash static GUI + proxies local bitcoind RPC with zero CORS errors
# ------------------------------------------------------------------
server {
    listen 80;
    server_name _;

    root /var/www/vkhash;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # Same-origin proxy for local bitcoind JSON-RPC
    location /rpc {
        proxy_pass http://127.0.0.1:${cfg.port}/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
    }
}
`;
}

export function formatBtc(btc: number, unit: 'btc' | 'sats'): string {
  if (unit === 'sats') {
    const sats = Math.round(btc * 100_000_000);
    return `${sats.toLocaleString()} sats`;
  }
  return `${btc.toFixed(8)} BTC`;
}

export function formatHashrateHps(hps: number): string {
  if (!Number.isFinite(hps) || hps <= 0) return '—';
  const units = ['H/s', 'KH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s', 'ZH/s'];
  let val = hps;
  let idx = 0;
  while (val >= 1000 && idx < units.length - 1) {
    val /= 1000;
    idx++;
  }
  return `${val.toFixed(2)} ${units[idx]}`;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 100 ? 0 : 2)} ${units[idx]}`;
}
