# Scheduled CRM backups

This Cloudflare Worker creates timestamped JSON snapshots from the `crm_records` D1 table and stores them in the `BACKUPS` R2 bucket.

- Cron Trigger: every hour (`0 * * * *`, UTC)
- The Worker reads `backupEnabled` and `backupFrequency` from the CRM SETTINGS table.
- Supported intervals: hourly, every 6 hours, every 12 hours, daily, weekly.
- The admin can enable/disable automatic backups and choose the interval from CRM → Admin Settings → Database & backup.
- The Pages Function uses the same `BACKUPS` binding for manual backups.

Create the `navicrm-backups` R2 bucket before deploying. The Worker config already contains the existing D1 database name and ID.

Deploy from the repository root:

```bash
npx wrangler login
npx wrangler deploy --config backup-worker/wrangler.jsonc
```
