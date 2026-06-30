# Oracle Cloud deployment

This deploys the Timing session server, Redis, and HTTPS/WSS reverse proxy on one Oracle Cloud VM. Vercel keeps serving the web client, but `VITE_SERVER_WS_URL` points to this VM instead of a temporary Quick Tunnel.

## 1. Create the VM

Use an Oracle Cloud Ubuntu 24.04 VM. For QA, an Always Free shape is enough to start.

Open these ingress ports in the VM's security list or NSG:

- `22/tcp`: SSH from your IP
- `80/tcp`: Caddy ACME HTTP challenge
- `443/tcp`: HTTPS and WSS

Reserve a public IPv4 address if you want the endpoint to survive instance restarts.

## 2. Install Docker

SSH into the VM:

```bash
ssh ubuntu@<PUBLIC_IP>
```

Install Docker and the Compose plugin:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker
```

## 3. Upload the repository

From the Mac:

```bash
rsync -az \
  --exclude node_modules \
  --exclude src/client/node_modules \
  --exclude src/client/dist \
  --exclude '*/bin' \
  --exclude '*/obj' \
  --exclude '.git' \
  /Users/leemae/Desktop/timing/ \
  ubuntu@<PUBLIC_IP>:~/timing/
```

Or use the deploy helper:

```bash
ASPNETCORE_ENVIRONMENT=Development AUTHENTICATION_MODE=Development \
  ./scripts/deploy-oci-vm.sh ubuntu@<PUBLIC_IP> <PUBLIC_IP>.sslip.io
```

If reusing the existing BitSage Oracle Cloud instance, use the BitSage-style
`rsync + systemd` deploy helper instead of Docker:

```bash
ASPNETCORE_ENVIRONMENT=Development AUTHENTICATION_MODE=Development \
  ./scripts/deploy-bitsage-oci.sh
```

The helper defaults to the BitSage OCI host and SSH key:

- host: `opc@168.107.56.143`
- key: `/Users/leemae/Desktop/bitsage/.ssh/oracle_bitsage.key`
- public HTTPS host: `168.107.56.143.sslip.io`

Override them when needed:

```bash
TIMING_OCI_IP=<PUBLIC_IP> \
TIMING_OCI_KEY=/path/to/key \
TIMING_SERVER_HOST=<PUBLIC_IP>.sslip.io \
ASPNETCORE_ENVIRONMENT=Development \
AUTHENTICATION_MODE=Development \
  ./scripts/deploy-bitsage-oci.sh
```

## 4. Start the server

On the VM:

```bash
cd ~/timing/deploy/oci
cp .env.example .env
```

Edit `.env`:

```bash
nano .env
```

For QA without a custom domain, set:

```bash
SERVER_HOST=<PUBLIC_IP>.sslip.io
REDIS_PASSWORD=<long-random-password>
ASPNETCORE_ENVIRONMENT=Development
AUTHENTICATION_MODE=Development
```

Start the stack:

```bash
docker compose up -d --build
docker compose ps
```

Verify readiness:

```bash
curl -i https://<PUBLIC_IP>.sslip.io/health/ready
```

Expected status is `200` with:

```json
{"status":"ready","dependency":"redis"}
```

## 5. Point Vercel to Oracle Cloud

Set the Vercel production WebSocket URL:

```bash
cd /Users/leemae/Desktop/timing/src/client
npx vercel env rm VITE_SERVER_WS_URL production --yes
npx vercel env add VITE_SERVER_WS_URL production
```

When prompted, enter:

```text
wss://<PUBLIC_IP>.sslip.io/ws
```

Then redeploy:

```bash
npx vercel --prod --yes
```

The existing Vercel URL remains the same:

```text
https://client-five-sepia-27.vercel.app
```

## 6. Apps in Toss mode

For browser QA through Vercel, keep:

```bash
ASPNETCORE_ENVIRONMENT=Development
AUTHENTICATION_MODE=Development
```

For Apps in Toss QA or final build, update the VM `.env`:

```bash
ASPNETCORE_ENVIRONMENT=Production
AUTHENTICATION_MODE=AppsInTossGameUserKey
```

Restart:

```bash
docker compose up -d
```

The client must also be built for Toss auth:

```bash
cd /Users/leemae/Desktop/timing/src/client
VITE_SERVER_WS_URL=wss://<PUBLIC_HOST>/ws npm run build:ait
```

## Operations

View logs:

```bash
docker compose logs -f timing-server
docker compose logs -f caddy
```

Restart:

```bash
docker compose restart
```

Deploy updated code after re-uploading the repo:

```bash
cd ~/timing/deploy/oci
docker compose up -d --build
```

Back up Redis AOF data:

```bash
docker run --rm -v timing-oci_redis-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/redis-data-$(date +%Y%m%d%H%M%S).tgz -C /data .
```
