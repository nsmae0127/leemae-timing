#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

remote_ip="${TIMING_OCI_IP:-168.107.56.143}"
remote_user="${TIMING_OCI_USER:-opc}"
key_file="${TIMING_OCI_KEY:-/Users/leemae/Desktop/bitsage/.ssh/oracle_bitsage.key}"
remote_dir="${TIMING_REMOTE_DIR:-/opt/timing-server}"
server_host="${TIMING_SERVER_HOST:-${remote_ip}.sslip.io}"
server_port="${TIMING_SERVER_PORT:-5091}"
public_health_url="${TIMING_PUBLIC_HEALTH_URL:-https://$server_host/health/ready}"
public_ws_url="${TIMING_PUBLIC_WS_URL:-wss://$server_host/ws}"
aspnet_environment="${ASPNETCORE_ENVIRONMENT:-Development}"
auth_mode="${AUTHENTICATION_MODE:-Development}"
storage_mode="${TIMING_STORAGE_MODE:-Redis}"
redis_connection="${TIMING_REDIS_CONNECTION:-localhost:6379}"

ssh_options=(
  -F /dev/null
  -i "$key_file"
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
  -o BatchMode=yes
  -o ConnectTimeout=30
  -o ServerAliveInterval=10
  -o ServerAliveCountMax=3
  -o LogLevel=ERROR
)

if [ ! -f "$key_file" ]; then
  echo "SSH key not found: $key_file" >&2
  exit 66
fi

echo "=========================================================="
echo "[Timing] Deploying to existing BitSage OCI instance"
echo "Host: $remote_user@$remote_ip"
echo "Public server host: $server_host"
echo "Storage mode: $storage_mode"
echo "=========================================================="

echo "Step 1: Checking remote architecture..."
remote_arch="$(
  ssh "${ssh_options[@]}" "$remote_user@$remote_ip" 'uname -m'
)"

case "$remote_arch" in
  x86_64 | amd64)
    runtime_id="linux-x64"
    caddy_arch="amd64"
    ;;
  aarch64 | arm64)
    runtime_id="linux-arm64"
    caddy_arch="arm64"
    ;;
  *)
    echo "Unsupported remote architecture: $remote_arch" >&2
    exit 65
    ;;
esac

echo "Remote architecture: $remote_arch -> $runtime_id"

publish_dir="$(mktemp -d "${TMPDIR:-/tmp}/timing-publish.XXXXXX")"
cleanup() {
  rm -rf "$publish_dir"
}
trap cleanup EXIT

echo "Step 2: Publishing self-contained server..."
dotnet publish "$repo_root/src/server/Timing.Server/Timing.Server.csproj" \
  --configuration Release \
  --runtime "$runtime_id" \
  --self-contained true \
  --output "$publish_dir" \
  /p:DebugType=none \
  /p:DebugSymbols=false

echo "Step 3: Uploading published files..."
ssh "${ssh_options[@]}" "$remote_user@$remote_ip" "sudo mkdir -p '$remote_dir' && sudo chown '$remote_user:$remote_user' '$remote_dir'"
rsync -az --delete \
  -e "ssh -F /dev/null -i '$key_file' -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=10 -o ServerAliveCountMax=3 -o LogLevel=ERROR" \
  "$publish_dir/" \
  "$remote_user@$remote_ip:$remote_dir/"

echo "Step 4: Installing Redis/Caddy and configuring systemd..."
ssh "${ssh_options[@]}" "$remote_user@$remote_ip" \
  "REMOTE_DIR='$remote_dir' SERVER_HOST='$server_host' SERVER_PORT='$server_port' ASPNETCORE_ENVIRONMENT='$aspnet_environment' AUTHENTICATION_MODE='$auth_mode' STORAGE_MODE='$storage_mode' REDIS_CONNECTION='$redis_connection' CADDY_ARCH='$caddy_arch' bash -s" <<'REMOTE'
set -euo pipefail

install_with_dnf() {
  sudo dnf install -y "$@"
}

install_with_apt() {
  sudo apt-get update
  sudo apt-get install -y "$@"
}

if [ "$STORAGE_MODE" != "Memory" ] && [ "$STORAGE_MODE" != "memory" ] && ! command -v redis-server >/dev/null 2>&1; then
  if command -v dnf >/dev/null 2>&1; then
    install_with_dnf redis
  elif command -v apt-get >/dev/null 2>&1; then
    install_with_apt redis-server
  else
    echo "No supported package manager found for Redis installation" >&2
    exit 1
  fi
fi

sudo systemctl daemon-reload || true

if [ "$STORAGE_MODE" = "Memory" ] || [ "$STORAGE_MODE" = "memory" ]; then
  echo "Skipping Redis service setup because Storage:Mode is Memory."
elif sudo systemctl enable --now redis-server.service >/dev/null 2>&1; then
  echo "Redis service is active: redis-server.service"
elif sudo systemctl enable --now redis.service >/dev/null 2>&1; then
  echo "Redis service is active: redis.service"
elif systemctl list-unit-files | grep -q '^redis-server\.service'; then
  sudo systemctl enable --now redis-server.service
elif systemctl list-unit-files | grep -q '^redis\.service'; then
  sudo systemctl enable --now redis.service
else
  echo "Redis service unit was not found after installation" >&2
  exit 1
fi

if ! command -v caddy >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
  install_with_apt caddy
fi

if ! command -v caddy >/dev/null 2>&1; then
  caddy_tmp="$(mktemp)"
  curl -fsSL --retry 3 --connect-timeout 15 \
    "https://caddyserver.com/api/download?os=linux&arch=$CADDY_ARCH" \
    -o "$caddy_tmp"
  sudo install -m 0755 "$caddy_tmp" /usr/local/bin/caddy
  rm -f "$caddy_tmp"
fi
caddy_bin="$(command -v caddy)"

if ! id -u caddy >/dev/null 2>&1; then
  sudo useradd --system --home /var/lib/caddy --shell /usr/sbin/nologin caddy
fi
sudo mkdir -p /var/lib/caddy /var/log/caddy
sudo chown -R caddy:caddy /var/lib/caddy /var/log/caddy

sudo tee /etc/systemd/system/caddy.service >/dev/null <<SERVICE
[Unit]
Description=Caddy web server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=caddy
Group=caddy
Environment=XDG_DATA_HOME=/var/lib/caddy
Environment=XDG_CONFIG_HOME=/etc/caddy
ExecStart=$caddy_bin run --config /etc/caddy/Caddyfile --adapter caddyfile
ExecReload=$caddy_bin reload --config /etc/caddy/Caddyfile --force
Restart=on-failure
RestartSec=5s
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
SERVICE

sudo chmod +x "$REMOTE_DIR/Timing.Server"
sudo restorecon -RF "$REMOTE_DIR" 2>/dev/null || true

sudo tee /etc/systemd/system/timing-server.service >/dev/null <<SERVICE
[Unit]
Description=Timing Apps in Toss session server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$REMOTE_DIR
Environment=ASPNETCORE_URLS=http://127.0.0.1:$SERVER_PORT
Environment=ASPNETCORE_ENVIRONMENT=$ASPNETCORE_ENVIRONMENT
Environment=Authentication__Mode=$AUTHENTICATION_MODE
Environment=Storage__Mode=$STORAGE_MODE
Environment=ConnectionStrings__Redis=$REDIS_CONNECTION
ExecStart=$REMOTE_DIR/Timing.Server
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
SERVICE

sudo mkdir -p /etc/caddy/conf.d
if [ ! -s /etc/caddy/Caddyfile ]; then
  sudo tee /etc/caddy/Caddyfile >/dev/null <<'CADDYROOT'
import /etc/caddy/conf.d/*.caddy
CADDYROOT
elif ! sudo grep -Fq 'import /etc/caddy/conf.d/*.caddy' /etc/caddy/Caddyfile; then
  printf '\nimport /etc/caddy/conf.d/*.caddy\n' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
fi

sudo tee /etc/caddy/conf.d/timing.caddy >/dev/null <<CADDY
$SERVER_HOST {
	encode zstd gzip
	reverse_proxy 127.0.0.1:$SERVER_PORT
}
CADDY

if command -v firewall-cmd >/dev/null 2>&1; then
  sudo firewall-cmd --permanent --add-service=http || true
  sudo firewall-cmd --permanent --add-service=https || true
  sudo firewall-cmd --reload || true
fi

if command -v iptables >/dev/null 2>&1; then
  sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null \
    || sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT || true
  sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null \
    || sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT || true
fi

sudo systemctl daemon-reload
sudo systemctl enable timing-server.service
sudo systemctl restart timing-server.service
sudo systemctl enable caddy.service
sudo "$caddy_bin" validate --config /etc/caddy/Caddyfile
sudo systemctl restart caddy.service

echo "Timing server status:"
sudo systemctl status timing-server.service --no-pager | grep -E 'Active:|Main PID:' || true
echo "Caddy status:"
sudo systemctl status caddy.service --no-pager | grep -E 'Active:|Main PID:' || true
REMOTE

echo "Step 5: Verifying public health endpoint..."
curl -i --connect-timeout 10 "$public_health_url"

echo "=========================================================="
echo "Timing deployment complete."
echo "Health: $public_health_url"
echo "WebSocket: $public_ws_url"
echo "Set Vercel VITE_SERVER_WS_URL to: $public_ws_url"
echo "=========================================================="
