# Cloud trial: Google Cloud Run + Neon

The app runs on Google Cloud Run, the data sits in Neon (PostgreSQL), and GitHub makes a daily encrypted backup. The laptop can be off. Expected cost for two users: about Rs 0-50 a month. Google charges the card if use goes past the free allowance. For daily billing on a rented server, see `DEPLOY.md`.

**Use test data first.** Import real shop data only once you are happy with the trial.

## Set up (once)

1. **Backup key** (Mac): `brew install age`, then `age-keygen -o ~/accountant-backup-key.txt`. It prints a public key (`age1...`). The file is the private key: keep copies offline. **Without it no backup can be opened.** Never put it in GitHub.
2. **Neon**: project `accountant` (`red-morning-04037058`), Postgres 18, region AWS Singapore. Set compute to **0.25 minimum and maximum**. If you ever move to a newer Postgres, raise `PG_VERSION` in `.github/workflows/backup.yml` too. Install its tool with `npm i -g neon`, then `neon login`. **Don't run `neon deploy` or `neon env pull` in this folder**: they write the cloud address into `.env`, and the tests would then run against the real database.
3. **Google Cloud**: at console.cloud.google.com create a project and turn on billing. Under Billing > Budgets & alerts, add a Rs 100 budget. It sends an email; it does not stop charges.
4. **Tools and sign-in** (Mac):
   ```
   brew install --cask gcloud-cli
   gcloud auth login
   gcloud config set project YOUR_PROJECT_ID
   gcloud config set run/region asia-southeast1
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   ```
5. **Secrets.** The first command sends the direct Neon string straight to Google without showing it:
   ```
   neon connection-string production --project-id red-morning-04037058 --database-name neondb --role-name neondb_owner | tr -d '\n' | gcloud secrets create accountant-db --data-file=-
   openssl rand -base64 32 | tr -d '\n' | gcloud secrets create accountant-auth --data-file=-
   ```
6. **Permissions** for the account Cloud Run builds and runs as:
   ```
   PROJECT=$(gcloud config get-value project)
   NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
   for ROLE in roles/secretmanager.secretAccessor roles/run.builder; do
     gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$NUMBER-compute@developer.gserviceaccount.com --role=$ROLE --condition=None
   done
   ```

## Updates

Push to `main` on GitHub (`github.com/Mano181/accountant`). `.github/workflows/deploy.yml` runs the type check and all tests on a throwaway database and, only if they pass, updates the live app. Watch it under the repository's Actions tab. To undo a bad update, `git revert` it and push.

GitHub signs in to Google without a stored key: a workload identity pool `github` trusts only this repository's `main` branch, as the service account `github-deploy`.

## Deploy by hand (first time, or if GitHub is down)

From the project folder. `gcloud meta list-files-for-upload` shows what will be sent; there must be no backups or Excel files in it.

```
NUMBER=$(gcloud projects describe $(gcloud config get-value project) --format='value(projectNumber)')
gcloud run deploy accountant --source . --allow-unauthenticated \
  --memory 1Gi --cpu 1 --min-instances 0 --max-instances 1 \
  --set-env-vars AUTH_URL=https://accountant-$NUMBER.asia-southeast1.run.app \
  --set-secrets DATABASE_URL=accountant-db:latest,AUTH_SECRET=accountant-auth:latest
```

`--allow-unauthenticated` only means Google does not ask for a Google login; the app's own sign-in still protects everything. `--max-instances 1` caps the bill. New database migrations are applied before the app starts (`deploy/cloud-start.sh`).

The first time, open `https://accountant-NUMBER.asia-southeast1.run.app` (use this address, not another one Google prints, or sign-in fails) and **sign up straight away**: the first person to sign up becomes the owner, then sign-up closes. Add the second user in Settings > Team.

Now and then delete old images in Artifact Registry > cloud-run-source-deploy to stay within the 0.5 GB free storage.

## Daily backup

Create a **private** GitHub repository and push the code (pushing the schedule needs `gh auth refresh -h github.com -s workflow`). In Settings > Secrets and variables > Actions add a **secret** `DATABASE_URL` (the Neon string) and a **variable** `BACKUP_AGE_RECIPIENT` (the `age1...` public key). Then Actions > Daily backup > **Run workflow** to check it works.

Every night about 02:17 IST GitHub copies the database, proves the copy restores, encrypts it and keeps it for 90 days (Actions > Daily backup > a run > Artifacts). GitHub emails you if a run fails. At most a day of entries can be lost. Settings > Backups in the app does not show these backups.

To restore, unzip the artifact and load it into a **new, empty** Neon database:

```
age -d -i ~/accountant-backup-key.txt accountant-....dump.age > backup.dump
docker run --rm -i postgres:18-alpine pg_restore --no-owner --exit-on-error -d "<new Neon string>" < backup.dump
```

Then store the new string (paste it, press Return, then Ctrl-D: `tr -d '\n' | gcloud secrets versions add accountant-db --data-file=-`), run the deploy command again, update the GitHub secret, and delete `backup.dump`.

## Vyapar import

Not tested on Cloud Run yet. The safe way is to import on the Mac, back that database up, and restore it into Neon as above.
