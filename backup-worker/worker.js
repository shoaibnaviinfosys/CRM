const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

async function setting(DB, key, fallback) {
  const row = await DB.prepare(
    "SELECT data_json FROM crm_records WHERE table_name='SETTINGS' AND record_id=?"
  ).bind(key).first();
  if (!row) return fallback;
  try {
    const record = JSON.parse(row.data_json);
    return JSON.parse(record.value);
  } catch {
    return fallback;
  }
}

async function shouldRun(DB, frequency, now) {
  const last = await DB.prepare("SELECT value FROM crm_meta WHERE key='last_scheduled_backup_at'").first();
  if (!last?.value) return true;
  const elapsed = now.getTime() - new Date(last.value).getTime();
  const intervals = { hourly: 1, '6hours': 6, '12hours': 12, daily: 24, weekly: 168 };
  const hours = intervals[frequency] || 24;
  return elapsed >= hours * 60 * 60 * 1000;
}

async function createSnapshot(env, kind = 'scheduled') {
  const result = await env.DB.prepare(
    'SELECT table_name, record_id, data_json FROM crm_records ORDER BY table_name, record_id'
  ).all();
  const tables = {};
  for (const row of result.results || []) {
    (tables[row.table_name] ||= []).push(JSON.parse(row.data_json));
  }
  const createdAt = new Date().toISOString();
  const payload = {
    product: 'Navi Infosys CRM',
    formatVersion: 1,
    kind,
    createdAt,
    tables
  };
  const stamp = createdAt.replace(/[:.]/g, '-');
  const key = `${kind}/${stamp}.json`;
  await env.BACKUPS.put(key, JSON.stringify(payload), {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { product: 'Navi Infosys CRM', kind, createdAt }
  });
  return { key, createdAt, tableCount: Object.keys(tables).length, recordCount: Object.values(tables).reduce((n, rows) => n + rows.length, 0) };
}

export default {
  async scheduled(controller, env, ctx) {
    if (!env.DB || !env.BACKUPS) throw new Error('Bind DB and BACKUPS before enabling scheduled backups.');
    const enabled = await setting(env.DB, 'backupEnabled', false);
    if (enabled !== true) return;
    const frequency = await setting(env.DB, 'backupFrequency', 'daily');
    const now = new Date();
    if (!(await shouldRun(env.DB, frequency, now))) return;
    const backup = await createSnapshot(env, 'scheduled');
    await env.DB.prepare("INSERT OR REPLACE INTO crm_meta(key,value) VALUES('last_scheduled_backup_at',?)")
      .bind(backup.createdAt).run();
  },
  async fetch(request, env) {
    if (request.method !== 'GET') return json({ ok: false, error: 'Method not allowed.' }, 405);
    return json({ ok: true, service: 'Navi CRM scheduled backup worker', note: 'Backups run automatically from the configured Cron Trigger.' });
  }
};
