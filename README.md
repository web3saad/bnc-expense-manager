# BNC Solutions Accounts

Simple shared expense and income tracker for the three partners (Jazil, Saad, Arshak).

- Website: https://web3saad.github.io/bnc-expense-manager/ (GitHub Pages, served from `docs/`)
- API: https://bnc-accounts.bandc.online (small Python + SQLite service on the VPS, from `server/`)

The site asks for one shared passcode. All data lives on the VPS, not in the browser.

## Pages

- **Overview** shows who pays whom, each partner's balance, and the totals. The AED rate is at the bottom.
- **+ Add** records an expense, income, or a partner payment. When someone pays back, add a Partner payment and the balances update.
- **Entries** lists everything. Tap an entry to edit or delete it.

## How it is deployed on the VPS

The VPS already runs other sites behind an nginx container, so the API runs as its own container on the same Docker network and nginx proxies to it by name.

| Item | Location |
|------|----------|
| API code and first-run figures | `/opt/bnc-accounts/` (`server.py`, `seed.json`) |
| Settings (passcode, allowed site address) | `/etc/bnc-accounts.env` (root only) |
| Database | `/var/lib/bnc-accounts/bnc.db` |
| Container | `bnc-accounts` on network `bnc_internal`, no published ports |
| nginx site | the `BNC ACCOUNTS` block at the end of `/opt/bnc/infrastructure/nginx/bnc.conf` |
| Address | `bnc-accounts.bandc.online` (covered by the existing `*.bandc.online` DNS and certificate) |

Start (or recreate) the container:

```bash
docker run -d --name bnc-accounts --restart unless-stopped --network bnc_internal \
  --user 65534:65534 --read-only --cap-drop ALL --security-opt no-new-privileges \
  --memory 128m --pids-limit 64 --env-file /etc/bnc-accounts.env \
  -v /opt/bnc-accounts:/app:ro -v /var/lib/bnc-accounts:/data \
  -e PYTHONDONTWRITEBYTECODE=1 \
  python:3.13-alpine python /app/server.py
```

The nginx block is a normal HTTPS server for `bnc-accounts.bandc.online` that sets
`proxy_set_header X-Forwarded-For $remote_addr;` and proxies to `http://bnc-accounts:8787`.

## Common tasks

Change the passcode:

```bash
nano /etc/bnc-accounts.env && docker restart bnc-accounts
```

Update the API after changing `server/server.py`:

```bash
scp server/server.py root@<vps>:/opt/bnc-accounts/ && ssh root@<vps> docker restart bnc-accounts
```

Back up the data (single file):

```bash
sqlite3 /var/lib/bnc-accounts/bnc.db ".backup /root/bnc-accounts-$(date +%F).db"
```

Update the website: edit files in `docs/`, commit and push to `main`. GitHub Pages republishes in about a minute.
