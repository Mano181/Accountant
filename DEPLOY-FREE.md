# Free cloud trial: Render + Neon

The app runs on Render, the data sits in Neon, and GitHub makes a weekly encrypted backup. The laptop can be off. Cost: Rs 0. For daily billing use `DEPLOY.md` (rented server) or Render's paid Starter plan: see "Speed" below.

**Use test data first.** Import real shop data only once you are happy with the trial.

## Speed

Render's free plan sleeps after 15 minutes unused and gives the app about a tenth of a CPU. Measured on a Mac with the same limits (Render itself may be slower):

| | Free (0.1 CPU) | Starter, about $7 a month (0.5 CPU) |
|---|---|---|
| Waking up | about 70 s | does not sleep |
| First page after waking | about 20 s | about 1 s |
| Later pages | 2-7 s | under 1 s |
| Peak memory (limit 512 MB) | 285 MB | 304 MB |

## Set up

1. **Backup key** (Mac): `brew install age`, then `age-keygen -o ~/accountant-backup-key.txt`. It prints a public key (`age1...`). The file is the private key: keep copies offline. **Without it no backup can be opened.** Never put it in GitHub.
2. **GitHub**: create a **private** repository and push the code. Business data is not in it (`backups/` and `ExcelSheet/` are git-ignored).
3. **Neon**: new project, **Postgres 16** (the backup uses version 16 tools), region **Singapore**. Copy the **direct** connection string (connection pooling off).
4. **Render**: New > Blueprint, choose the repository. It reads `render.yaml`. Paste the Neon string as `DATABASE_URL`. The sign-in secret is generated for you.
5. When it says Live, open the `https://....onrender.com` address and **sign up straight away**: the first person to sign up becomes the owner, then sign-up closes. Add the second user in Settings > Team.
6. **Weekly backup** (GitHub repository > Settings > Secrets and variables > Actions): add a **secret** `DATABASE_URL` (the Neon string) and a **variable** `BACKUP_AGE_RECIPIENT` (the `age1...` public key). Then Actions > Weekly backup > **Run workflow** to check it works.

## Backups

Every Sunday about 02:17 IST GitHub copies the database, proves the copy restores, encrypts it and keeps it for 90 days (Actions > Weekly backup > a run > Artifacts). GitHub emails you if a run fails. Up to a week of entries can be lost; for daily backups change the last `6` in the `cron` line of `.github/workflows/backup.yml` to `*`. Settings > Backups in the app does not show these backups.

To restore, unzip the artifact and load it into a **new, empty** Neon database:

```
age -d -i ~/accountant-backup-key.txt accountant-....dump.age > backup.dump
docker run --rm -i postgres:16-alpine pg_restore --no-owner --exit-on-error -d "<new Neon string>" < backup.dump
```

Then put the new string in Render (Environment > `DATABASE_URL`) and in the GitHub secret, and delete `backup.dump`.

## Vyapar import

Don't run it on the free plan (too little CPU, and not tested there). Import on the Mac, back that database up, and restore it into Neon as above.

## Updates

Push to GitHub. Render rebuilds, and `deploy/render-start.sh` applies new migrations before the app starts. If a build fails while downloading fonts, click Manual Deploy to try again.
