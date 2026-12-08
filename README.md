# Navi Infosys CRM — Cloudflare D1 Edition

This release moves the CRM backend from Google Apps Script + Google Sheets to Cloudflare Pages Functions + D1. It retains the existing CRM interface and core workflows, removes Meta Lead Ads and generic inbound webhooks, and adds username login, account recovery, granular employee permissions, division controls, and R2 backup support.

## What is included

- Existing CRM workspace: leads, pipeline stages, follow-ups, activity history, lead scoring, CSV import/export, shared views, custom fields, statuses, sources, lost reasons, employee management, assignment and audit history.
- Cloudflare D1 persistence through the `DB` binding.
- Username + password login. The first administrator username defaults to `shoaib.naviinfosys@gmail.com`.
- Passwords are stored as salted PBKDF2 hashes. They are never displayed. Admins can set a new employee password at any time; users can update their own username and password.
- First-run admin setup protected by `ADMIN_SETUP_SECRET` and recovery protected by `ADMIN_RECOVERY_SECRET`.
- Employee permissions enforced in the backend: add/edit/delete leads, import/export, assign leads, view all leads, takeover and edit unassigned leads.
- Independent Service and Academy enable/disable controls, enforced by the backend for every role.
- Manual R2 backup from Admin Settings and a separate Cron Worker for scheduled backups.
- Meta Lead Ads and generic inbound webhook endpoints removed.

## Important: safe cutover

The current live CRM is not changed by creating this project ZIP. Keep the old Pages deployment and Apps Script project untouched until the new deployment has passed the checks below. The Google Sheet is reported to be empty, so there is no lead data to migrate. This release creates a fresh D1 schema automatically on its first API request.

## Step 1 — Prepare Cloudflare secrets

Open **Cloudflare Dashboard → Workers & Pages → your existing CRM Pages project → Settings → Variables and Secrets**. Add these as encrypted secrets in the **Production** environment:

| Name | Value |
|---|---|
| `ADMIN_SETUP_SECRET` | A long one-time setup secret you generate and keep temporarily |
| `ADMIN_RECOVERY_SECRET` | A different long secret. Keep this permanently in a password manager |

Add this as a plain-text variable (optional; the code uses this default if omitted):

| Name | Value |
|---|---|
| `INITIAL_ADMIN_USERNAME` | `shoaib.naviinfosys@gmail.com` |

On a Mac, generate two different random values in Terminal with:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Use the first for `ADMIN_SETUP_SECRET` and the second for `ADMIN_RECOVERY_SECRET`. Do not paste either secret into GitHub or into the CRM frontend.

The `DB` D1 binding should already exist in the Pages project:

- Variable name: `DB`
- Database: `navicrm`
- Database ID: `8e04f7b5-d29c-468b-a377-2e86c52520b0`

If it is not present in both Production and Preview, add it under **Settings → Bindings → Add → D1 database**. Cloudflare requires a redeployment after changing a Pages binding.

## Step 2 — Replace the GitHub project files

1. Download and unzip this project package.
2. Open the GitHub repository currently connected to your Cloudflare Pages project.
3. Replace the repository contents with the contents of the `CRM-main` folder. Keep the folder contents at the repository root; do not upload an extra nested `CRM-main/` directory.
4. Commit the changes to the branch connected to Cloudflare Pages (usually `main`).
5. Wait for Cloudflare Pages to finish the deployment.

The `functions/` folder must be included in the repository. Do not deploy only `index.html`; the API backend is in `functions/api/crm.js`.

## Step 3 — Create the first administrator

1. Open the newly deployed CRM URL.
2. The first-run screen should show the administrator setup page.
3. Enter the value of `ADMIN_SETUP_SECRET` from Cloudflare.
4. Create your own admin password (minimum 10 characters).
5. The username is `shoaib.naviinfosys@gmail.com` unless you changed `INITIAL_ADMIN_USERNAME`.
6. After the success message, return to Cloudflare Pages → Settings → Variables and Secrets and remove `ADMIN_SETUP_SECRET`.
7. Keep `ADMIN_RECOVERY_SECRET`. It is required if you ever need to recover the admin account.
8. Sign in with the admin username and the password you just created.

If you ever forget the admin password, use **Admin password recovery** on the login screen and enter the recovery secret. If you lose the recovery secret, replace it in Cloudflare with a new secret and redeploy; then use the new value.

## Step 4 — Verify the CRM before using it

Use a test lead first. Check these items:

- Admin can sign in and open the dashboard.
- Create, edit and archive a test lead.
- Change a lead stage and schedule/complete a follow-up.
- Create an employee, sign in as that employee in a private browser window, and verify their assigned permissions.
- Disable Service or Academy in **Admin Settings → Divisions** and verify that division is hidden and blocked; re-enable it after the test.
- Test CSV import/export only after confirming the correct permission settings.

Do not delete the old Apps Script deployment or remove old Google-related Cloudflare variables until the new CRM has passed these checks. After verification, the new CRM no longer uses `GAS_URL`, `CRM_PROXY_SECRET` or the old Apps Script backend; those old settings can then be removed.

## Step 5 — Configure R2 backups

R2 is optional for normal CRM operation. It is required for manual and scheduled backups.

1. In Cloudflare, open **R2 Object Storage** and create a Standard storage bucket named `navicrm-backups`.
2. Open your CRM Pages project → **Settings → Bindings → Add → R2 bucket**.
3. Set the variable name to `BACKUPS` and select `navicrm-backups`.
4. Save and redeploy the Pages project. This enables **Admin Settings → Database & backup → Create backup now**.

Cloudflare's published R2 free allowance currently includes 10 GB-month of Standard storage, 1 million Class A operations and 10 million Class B operations per month; usage beyond the free allowance can be billed. Infrequent Access storage is not included in that free tier. Check your Cloudflare usage dashboard periodically. [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/).

## Step 6 — Deploy scheduled backups

The separate Worker in `backup-worker/` checks the CRM's backup settings hourly and only writes a snapshot when automatic backups are enabled and the selected interval is due.

The included Worker configuration already points to the `navicrm` D1 database and `navicrm-backups` bucket.

On your Mac:

```bash
cd /path/to/your/unzipped/CRM-main
npx wrangler login
npx wrangler deploy --config backup-worker/wrangler.jsonc
```

Approve the Cloudflare login in your browser. The Worker is named `navi-crm-backup` and has an hourly Cron Trigger. In the CRM, open **Admin Settings → Database & backup**, enable automatic backups, choose hourly / every 6 hours / every 12 hours / daily / weekly, and save.

The Worker checks the selected interval on each hourly Cron Trigger. Cron schedules run in UTC; the included hourly trigger checks the interval in the Worker rather than assuming a local timezone. Cloudflare documentation: [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and [Scheduled Handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/).

## Step 7 — Final cleanup

Only after the new CRM is verified:

- Remove old `GAS_URL` and `CRM_PROXY_SECRET` variables from the Pages project.
- Retire the old Apps Script web app if it is no longer needed.
- Keep `ADMIN_RECOVERY_SECRET` stored safely outside GitHub.
- Keep the `DB` binding and, if using backups, the `BACKUPS` binding.

## Technical notes

- D1 tables are initialized automatically by the Pages Function. `migrations/0001_init.sql` is also included for reference/manual setup.
- The CRM stores records in D1's `crm_records` table with a table identifier, record identifier and JSON record. `crm_meta` stores setup and backup metadata.
- The API is same-origin at `/api/crm`; the browser does not connect to D1 directly.
- Sessions expire after 12 hours and are stored as token hashes.
- There is no Google Sheets data import in this release because the current Google Sheet is empty, per the project owner.
