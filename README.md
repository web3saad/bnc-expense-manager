# BNC Solutions Accounts

Simple shared expense and income tracker for the three partners.

- `docs/` is the website (GitHub Pages). Three pages: Overview, Add, Entries.
- `server/` is the small API and SQLite database that run on your VPS.

The site asks for one shared passcode. All data is stored on the VPS, not in the browser.

Replace `bnc.yourdomain.com` with the address of the site and `api.yourdomain.com` with the address of the API below.

---

## 1. DNS (at your domain provider)

| Name | Type | Value |
|------|------|-------|
| `api` | A | your VPS IP address |
| `bnc` | CNAME | `<your-github-username>.github.io` (only if you want the site on your own domain) |

The API needs its own sub-domain because GitHub Pages is https, and browsers block an https page from calling a plain http server.

## 2. VPS (over SSH)

```bash
# from your computer, in this folder
ssh user@your-vps 'sudo mkdir -p /opt/bnc'
scp server/server.py server/seed.json user@your-vps:/tmp/
scp server/bnc.service server/bnc.env.example server/Caddyfile user@your-vps:/tmp/
```

On the VPS:

```bash
sudo mv /tmp/server.py /tmp/seed.json /opt/bnc/
sudo mv /tmp/bnc.service /etc/systemd/system/bnc.service

# Settings: choose a long passcode and set your site address
sudo cp /tmp/bnc.env.example /etc/bnc.env
sudo nano /etc/bnc.env          # BNC_PASSCODE and BNC_ORIGIN
sudo chmod 600 /etc/bnc.env

# Start the API (it loads your current PDF figures the first time)
sudo systemctl daemon-reload
sudo systemctl enable --now bnc
curl http://127.0.0.1:8787/api/health      # should print {"ok": true}
```

`BNC_ORIGIN` must match the address of your site exactly, with no trailing slash, for example `https://bnc.yourdomain.com` or `https://yourname.github.io`.

HTTPS with Caddy (free certificate, automatic):

```bash
sudo apt install -y caddy
sudo cp /tmp/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile  # put your api sub-domain
sudo systemctl reload caddy
```

Then open `https://api.yourdomain.com/api/health` in a browser. You should see `{"ok": true}`.

Already running nginx instead of Caddy? Point a normal HTTPS server block at `http://127.0.0.1:8787` and pass `X-Forwarded-For`.

Keep the VPS firewall open for ports 80 and 443 only. Port 8787 is not exposed.

## 3. Website (GitHub Pages)

1. Edit `docs/config.js` and set `window.BNC_API` to `https://api.yourdomain.com`.
2. Create a GitHub repository and push this folder. `server/seed.json` and the env file are listed in `.gitignore` so your figures and passcode stay off GitHub.
3. In the repository go to Settings, then Pages. Choose Branch `main` and folder `/docs`.
4. For your own domain, add the domain in the same Pages screen and enable "Enforce HTTPS".

Open the site, enter the passcode, and share the address and passcode with Jazil and Arshak.

## Daily use

- **Overview** shows who pays whom, each partner's balance, and the totals.
- **+ Add** records an expense, income, or a partner payment. When someone pays back, add a Partner payment and the balances update.
- **Entries** lists everything. Tap an entry to edit or delete it.
- The AED rate is at the bottom of Overview.

## Backup (recommended)

All data is the single file `/var/lib/bnc/bnc.db`. A nightly copy:

```bash
sudo mkdir -p /var/backups/bnc
echo '0 3 * * * root sqlite3 /var/lib/bnc/bnc.db ".backup /var/backups/bnc/bnc-$(date +\%F).db"' | sudo tee /etc/cron.d/bnc-backup
sudo apt install -y sqlite3
```

## Change the passcode

```bash
sudo nano /etc/bnc.env && sudo systemctl restart bnc
```

Browsers that already signed in are asked for the new passcode on their next visit.
