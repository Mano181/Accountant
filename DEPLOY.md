# Deploying Accountant to the cloud

One live copy on a rented server, reached by phone and desktop over HTTPS. Nightly encrypted backups go to your Google Drive. Plan on about an hour the first time.

**Cost:** a 2 GB / 1-2 vCPU / 40 GB VPS in an India region is roughly Rs 500-1,000 a month, plus a domain (about Rs 700-1,000 a year). Google Drive free space is plenty for the backups.

## 1. Before you start (on your Mac)

1. **Pick a VPS**: Ubuntu 24.04 LTS, 2 GB RAM, 1-2 vCPU, 40 GB disk, Mumbai or Hyderabad region. Choose SSH-key login, not a password.
2. **Domain**: use a subdomain such as `books.yourshop.in`. Add an **A record** pointing it to the server's public IP. Wait until `ping books.yourshop.in` shows that IP.
3. **Backup key** (once, on your Mac, never on the server):
   ```
   brew install age
   age-keygen -o ~/accountant-backup-key.txt
   ```
   It prints `Public key: age1...`. That public key goes into `.env.prod`. **The file `accountant-backup-key.txt` is the private key.** Keep copies offline (a USB stick, a printout in a safe, your password manager). **If you lose it, every off-site backup is unreadable and cannot be recovered.** Never put it on the server or in Google Drive next to the backups.
4. **Google Drive access** (on your Mac, needs a browser):
   ```
   brew install rclone
   rclone config          # n (new remote), name: gdrive, storage: drive, then follow the prompts and sign in in the browser
   rclone config file     # shows where rclone.conf is
   ```
   Choose the scope **drive.file** if asked (rclone can then only see files it creates). To do it from the server instead, run `rclone authorize "drive"` on the Mac, sign in, and paste the token it prints when `rclone config` on the server asks for it. Any other rclone remote (S3, Backblaze B2, SFTP) works the same way.

## 2. Set up the server

SSH in (`ssh root@books.yourshop.in`), then:

```
# non-root user, firewall: only SSH, web
adduser deploy && usermod -aG sudo deploy
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw enable

# Docker
curl -fsSL https://get.docker.com | sh
usermod -aG docker deploy

# 2 GB of swap: building the app needs more memory than a 2 GB server has
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab

# automatic security updates
apt install -y unattended-upgrades
```

Harden SSH: in `/etc/ssh/sshd_config` set `PermitRootLogin no` and `PasswordAuthentication no`, then `systemctl restart ssh`. Open a second terminal and check `ssh deploy@...` works before you close the first one.

Log in as `deploy` from now on.

## 3. Install the app

```
git clone <your repo url> accountant && cd accountant     # or copy the folder with scp/rsync
cp .env.prod.example .env.prod
mkdir -p secrets
```

Edit `.env.prod`:

| Variable | Value |
|---|---|
| `DOMAIN` | `books.yourshop.in` |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `BACKUP_AGE_RECIPIENT` | the `age1...` public key from step 1 |
| `RCLONE_REMOTE` | `gdrive:AccountantBackups` (remote name : folder) |
| `REGISTRATION_ENABLED` | leave `false` |

Copy the rclone config from your Mac: `scp ~/.config/rclone/rclone.conf deploy@books.yourshop.in:accountant/secrets/rclone.conf` (path shown by `rclone config file`), then `chmod 600 secrets/rclone.conf`.

Start everything (first build takes 5-10 minutes):

```
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.prod ps
```

All services should show `running`/`healthy`. Open `https://books.yourshop.in`. Caddy fetches the certificate by itself (this needs ports 80 and 443 reachable and the A record correct).

## 4. First sign-in and data

1. Open the site and **sign up**. The first user becomes the owner; after that sign-up closes for everyone. Add staff in Settings > Team.
2. Create your business (Settings), then **Settings > Import from Vyapar** and import the full-history backup file.
3. Check that the numbers match what Vyapar shows (the import screen has a reconciliation check).

## 5. Check the backups

The service makes the first backup when it starts. Open **Settings > Backups**: it should show a green "All good", a recent local backup, an off-site copy "OK" and (after the first weekly run, which happens straight away) a passed restore test. A `.dump.age` file should appear in the Drive folder.

- Run one on demand: `./scripts/backup-now.sh`
- It runs at 02:00 server time every night. Kept on the server: 14 daily + 8 weekly. Kept in Drive: 14 daily + 8 weekly + 12 monthly.
- The dashboard shows a banner to the owner if the last backup is over 36 hours old (amber) or 72 hours / the upload is failing (red).
- **Download latest backup** on that page gives you the plain dump (it contains all your data; treat it like cash).

### Restore drill (do this once now, and again every few months)

On the Mac, download one `.dump.age` file from Drive, copy it to the server (`scp`), then on the server:

```
AGE_IDENTITY=~/accountant-backup-key.txt ./scripts/restore.sh backup.dump.age
```

(copy the key to the server only for the drill and delete it afterwards, or run the decrypt on your Mac: `age -d -i ~/accountant-backup-key.txt backup.dump.age > backup.dump` and pass the plain file to `restore.sh`.) The script restores into a **new** database `restore_YYYYMMDD_HHMMSS`, never over the live one, and prints user / business / invoice counts; compare them with the app. Drop it afterwards: `docker compose -f docker-compose.prod.yml --env-file .env.prod exec db psql -U accountant -d postgres -c 'DROP DATABASE restore_...'`.

**If the server is lost**: rent a new one, repeat steps 2-3 with the same `.env.prod` values (same `AUTH_SECRET` keeps people signed in), restore the latest backup with `restore.sh`, set `POSTGRES_DB=<restored database name>` in `.env.prod`, and run the `up -d` command again.

## 6. Put it on the phone

Open `https://books.yourshop.in` in **Chrome on Android** (menu > *Install app* / *Add to Home screen*) or **Safari on iPhone** (Share > *Add to Home Screen*). It opens full-screen like an app. Sign in once. Everyone, phone and desktop, now uses the same live data. Offline invoices are saved on the phone and sent when the connection returns.

## 7. Updating the app

```
cd accountant && git pull
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Database changes are applied automatically by the `migrate` step. The app is unavailable for about a minute. Take a backup first (`./scripts/backup-now.sh`) for anything big.

## 8. What to keep an eye on

- **Settings > Backups** green, and the dashboard banner absent. Check weekly.
- An uptime monitor on `https://books.yourshop.in/api/health` (UptimeRobot free plan, alert to your phone).
- Disk: `df -h` now and then (stay under 80%). Old Docker images: `docker image prune -f`.
- Logs: `docker compose -f docker-compose.prod.yml --env-file .env.prod logs --tail 100 app` (they rotate by themselves).
- Security updates are automatic; reboot when `/var/run/reboot-required` exists (`sudo reboot`, everything restarts by itself).
- Never publish ports 5432 or 3000; the compose file does not, and the firewall allows only 22, 80 and 443.
