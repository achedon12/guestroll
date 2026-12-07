/** What the data settings page shows about backups: shared by the server helper and the client panels. */
export interface BackupState {
  /** Files in storage and their size. Walking the storage is slow (a bucket: paginated listings), so the page estimates them. */
  files: number;
  bytes: number;
  /** `true` when `files` and `bytes` come from the database (photos, videos and voice notes), not a storage walk. */
  estimated: boolean;
  storage: string;
  retentionDays: number;
  schedule: { enabled: boolean; cron: string; keep: number };
  scheduleFromEnv: boolean;
  target: string;
  lastRun: { at: number; ok: boolean; name?: string; bytes?: number; error?: string } | null;
  nextRun: number | null;
  stored: { name: string; bytes: number }[];
}
