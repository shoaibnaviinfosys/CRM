-- Navi Infosys CRM D1 storage. The Pages Function also runs these CREATE statements safely.
CREATE TABLE IF NOT EXISTS crm_records (
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (table_name, record_id)
);
CREATE INDEX IF NOT EXISTS idx_crm_records_table ON crm_records(table_name);
CREATE TABLE IF NOT EXISTS crm_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
