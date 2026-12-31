# vkhash | fedora-server cockpit fork

**Fedora Cockpit plugin** fork of [VkHash](https://github.com/nicolascafaldo/bitaxe-mining-setup) — run the complete VkHash UI from your **headless Fedora Server** over `https://<server-ip>:9090` with zero CORS issues, zero mixed-content blocks, and native server-side LAN polling.

## Features (100% Feature Parity + Cockpit Server Integration)

- **Bitcoin Wallet**: Generate, encrypt, lock/unlock, import/restore, and manage local Bech32 (`bc1q`) & Legacy Bitcoin wallets with QR codes and coinbase payout selection.
- **Bitcoin Core Node & Stratum**: Connect to `bitcoind` JSON-RPC via Cockpit's server-side HTTP bridge (`cockpit.http`), inspect chain/network/mempool/mining telemetry, run interactive RPC commands, generate `bitcoin.conf` / `install-fedora.sh` / `systemd` units, and deploy `/etc/bitcoin/bitcoin.conf` directly.
- **Fedora Server Controls (Cockpit)**: Start, stop, and restart `bitcoind.service` and `ckpool-solo.service` via `systemctl`, and auto-detect the headless server's LAN IP(s) for Bitaxe Stratum configuration.
- **Bitaxe LAN Fleet**: Poll all Bitaxe Gamma 602 (and other AxeOS) miners on the server's LAN (`GET /api/system/info`) and push Stratum pool/worker configs (`PATCH /api/system`) directly from the Fedora host.
- **Odds & Costs Calculator**: Full solo mining odds, expected time to block, power draw, and electricity cost breakdown.

## Quick Install on Fedora Server

### 1. Install Cockpit & Build Tools

```bash
sudo dnf install -y cockpit nodejs npm git
sudo systemctl enable --now cockpit.socket
sudo firewall-cmd --permanent --add-service=cockpit
sudo firewall-cmd --reload
```

### 2. Clone, Build, and Install `cockpit-vkhash`

```bash
git clone https://github.com/nicolascafaldo/cockpit-vkhash.git
cd cockpit-vkhash
make build
sudo make install
```

*(For a non-root per-user install, run `make install-user` instead of `sudo make install`.)*

### 3. Open in Browser

Navigate to `https://<your-fedora-server-ip>:9090`, log in with your Fedora user, and click **VkHash Miner & Node** in the Cockpit sidebar.

## Standalone Development

You can still run the UI standalone outside Cockpit for rapid UI development:

```bash
npm install
npm run dev
```
