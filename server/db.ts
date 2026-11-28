import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const VIDEOS_DIR = path.join(DATA_DIR, 'videos');
const DB_PATH = path.join(DATA_DIR, 'aset_automation.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(VIDEOS_DIR)) {
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
}

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS automation_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    cron_expression TEXT NOT NULL DEFAULT '30 16 * * 1-5',
    timezone TEXT NOT NULL DEFAULT 'America/New_York',
    video_format TEXT NOT NULL DEFAULT '9:16',
    voice_name TEXT NOT NULL DEFAULT 'Charon',
    privacy_status TEXT NOT NULL DEFAULT 'public',
    auto_publish_youtube INTEGER NOT NULL DEFAULT 1,
    custom_focus TEXT NOT NULL DEFAULT 'Signature offer, customer benefits, and weekend specials',
    engine_mode TEXT NOT NULL DEFAULT 'free',
    business_type TEXT NOT NULL DEFAULT 'ecommerce',
    brand_name TEXT NOT NULL DEFAULT 'Your Brand Studio',
    brand_handle TEXT NOT NULL DEFAULT '@amormagics',
    brand_color TEXT NOT NULL DEFAULT '#10b981',
    brand_tone TEXT NOT NULL DEFAULT 'friendly',
    cta_text TEXT NOT NULL DEFAULT 'Follow & DM us to order today',
    spotlight_1 TEXT NOT NULL DEFAULT '',
    spotlight_2 TEXT NOT NULL DEFAULT '',
    include_live_trends INTEGER NOT NULL DEFAULT 0,
    auto_download_local INTEGER NOT NULL DEFAULT 1,
    social_platforms_json TEXT NOT NULL DEFAULT '["youtube","instagram","tiktok","facebook","linkedin","x"]',
    social_webhook_url TEXT NOT NULL DEFAULT '',
    instagram_account_id TEXT NOT NULL DEFAULT '',
    meta_access_token TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS youtube_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    channel_id TEXT,
    channel_title TEXT,
    channel_thumbnail TEXT,
    access_token TEXT,
    refresh_token TEXT,
    expiry_date INTEGER,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pipeline_runs (
    id TEXT PRIMARY KEY,
    run_date TEXT NOT NULL,
    trigger_type TEXT NOT NULL,
    status TEXT NOT NULL,
    current_step TEXT NOT NULL,
    stories_json TEXT,
    script_json TEXT,
    video_filename TEXT,
    duration_sec REAL,
    youtube_video_id TEXT,
    youtube_url TEXT,
    youtube_status TEXT,
    social_posts_json TEXT,
    error_message TEXT,
    logs_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );
`);

  const extraColumns = [
    `ALTER TABLE automation_settings ADD COLUMN engine_mode TEXT NOT NULL DEFAULT 'free'`,
    `ALTER TABLE automation_settings ADD COLUMN business_type TEXT NOT NULL DEFAULT 'ecommerce'`,
    `ALTER TABLE automation_settings ADD COLUMN brand_name TEXT NOT NULL DEFAULT 'Your Brand Studio'`,
    `ALTER TABLE automation_settings ADD COLUMN brand_handle TEXT NOT NULL DEFAULT '@amormagics'`,
    `ALTER TABLE automation_settings ADD COLUMN brand_color TEXT NOT NULL DEFAULT '#10b981'`,
    `ALTER TABLE automation_settings ADD COLUMN brand_tone TEXT NOT NULL DEFAULT 'friendly'`,
    `ALTER TABLE automation_settings ADD COLUMN cta_text TEXT NOT NULL DEFAULT 'Follow & DM us to order today'`,
    `ALTER TABLE automation_settings ADD COLUMN spotlight_1 TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE automation_settings ADD COLUMN spotlight_2 TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE automation_settings ADD COLUMN include_live_trends INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE automation_settings ADD COLUMN auto_download_local INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE automation_settings ADD COLUMN social_platforms_json TEXT NOT NULL DEFAULT '["youtube","instagram","tiktok","facebook","linkedin","x"]'`,
    `ALTER TABLE automation_settings ADD COLUMN social_webhook_url TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE automation_settings ADD COLUMN instagram_account_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE automation_settings ADD COLUMN meta_access_token TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE pipeline_runs ADD COLUMN social_posts_json TEXT`,
  ];
  for (const stmt of extraColumns) {
    try {
      db.exec(stmt);
    } catch {
      // Column already exists
    }
  }

  // Ensure default settings row exists
  const existingSettings = db.prepare('SELECT id FROM automation_settings WHERE id = 1').get();
  if (!existingSettings) {
    db.prepare(`
      INSERT INTO automation_settings (
        id, enabled, cron_expression, timezone, video_format, voice_name,
        privacy_status, auto_publish_youtube, custom_focus, engine_mode,
        business_type, brand_name, brand_handle, brand_color, brand_tone,
        cta_text, spotlight_1, spotlight_2, include_live_trends,
        auto_download_local, social_platforms_json, social_webhook_url,
        instagram_account_id, meta_access_token, updated_at
      ) VALUES (
        1, 0, '30 16 * * 1-5', 'America/New_York', '9:16', 'Charon',
        'public', 1, 'Signature offer, customer benefits, and weekend specials', 'free',
        'ecommerce', 'Your Brand Studio', '@amormagics', '#10b981', 'friendly',
        'Follow & DM us to order today', '', '', 0,
        1, '["youtube","instagram","tiktok","facebook","linkedin","x"]', '',
        '', '', ?
      )
    `).run(new Date().toISOString());
  }

export type BusinessType =
  | 'ecommerce'
  | 'restaurant'
  | 'realestate'
  | 'fitness'
  | 'beauty'
  | 'agency'
  | 'saas'
  | 'finance'
  | 'custom';

export type BrandTone = 'friendly' | 'luxury' | 'energetic' | 'expert';
export type SocialPlatform = 'youtube' | 'instagram' | 'tiktok' | 'facebook' | 'linkedin' | 'x';

export interface SocialPostResult {
  platform: SocialPlatform;
  status: 'published' | 'dispatched_webhook' | 'ready_manual' | 'skipped' | 'failed';
  detail: string;
  url?: string;
}

export interface AutomationSettings {
  enabled: boolean;
  cronExpression: string;
  timezone: string;
  videoFormat: '9:16' | '16:9';
  voiceName: 'Charon' | 'Kore' | 'Puck' | 'Fenrir' | 'Zephyr';
  privacyStatus: 'public' | 'unlisted' | 'private';
  autoPublishYouTube: boolean;
  customFocus: string;
  engineMode: 'free' | 'gemini';
  businessType: BusinessType;
  brandName: string;
  brandHandle: string;
  brandColor: string;
  brandTone: BrandTone;
  ctaText: string;
  spotlight1: string;
  spotlight2: string;
  includeLiveTrends: boolean;
  autoDownloadLocal: boolean;
  socialPlatforms: SocialPlatform[];
  socialWebhookUrl: string;
  instagramAccountId: string;
  hasMetaToken: boolean;
  updatedAt: string;
}

export interface AutomationSettingsInternal extends AutomationSettings {
  metaAccessToken: string;
}

export interface YouTubeAuthRecord {
  channelId: string | null;
  channelTitle: string | null;
  channelThumbnail: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  expiryDate: number | null;
  updatedAt: string;
}

export interface PipelineRunRecord {
  id: string;
  runDate: string;
  triggerType: 'scheduled' | 'manual';
  status: 'running' | 'completed' | 'failed';
  currentStep: string;
  stories: any | null;
  script: any | null;
  videoFilename: string | null;
  durationSec: number | null;
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  youtubeStatus: string | null;
  socialPosts: SocialPostResult[] | null;
  errorMessage: string | null;
  logs: { timestamp: string; step: string; message: string }[];
  createdAt: string;
  completedAt: string | null;
}

function parseJsonArray<T>(raw: any, fallback: T[]): T[] {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function getAutomationSettingsInternal(): AutomationSettingsInternal {
  const row: any = db.prepare('SELECT * FROM automation_settings WHERE id = 1').get();
  return {
    enabled: Boolean(row.enabled),
    cronExpression: row.cron_expression,
    timezone: row.timezone,
    videoFormat: row.video_format === '16:9' ? '16:9' : '9:16',
    voiceName: row.voice_name,
    privacyStatus: row.privacy_status,
    autoPublishYouTube: Boolean(row.auto_publish_youtube),
    customFocus: row.custom_focus,
    engineMode: row.engine_mode === 'gemini' ? 'gemini' : 'free',
    businessType: (row.business_type || 'ecommerce') as BusinessType,
    brandName: row.brand_name || 'Your Brand Studio',
    brandHandle: row.brand_handle || '@amormagics',
    brandColor: row.brand_color || '#10b981',
    brandTone: (row.brand_tone || 'friendly') as BrandTone,
    ctaText: row.cta_text || 'Follow & DM us to order today',
    spotlight1: row.spotlight_1 || '',
    spotlight2: row.spotlight_2 || '',
    includeLiveTrends: Boolean(row.include_live_trends),
    autoDownloadLocal: row.auto_download_local === undefined ? true : Boolean(row.auto_download_local),
    socialPlatforms: parseJsonArray<SocialPlatform>(row.social_platforms_json, [
      'youtube',
      'instagram',
      'tiktok',
      'facebook',
      'linkedin',
      'x',
    ]),
    socialWebhookUrl: row.social_webhook_url || '',
    instagramAccountId: row.instagram_account_id || '',
    metaAccessToken: row.meta_access_token || '',
    hasMetaToken: Boolean(row.meta_access_token),
    updatedAt: row.updated_at,
  };
}

export function getAutomationSettings(): AutomationSettings {
  const { metaAccessToken: _hidden, ...publicSettings } = getAutomationSettingsInternal();
  return publicSettings;
}

export function updateAutomationSettings(
  patch: Partial<AutomationSettings> & { metaAccessToken?: string }
): AutomationSettings {
  const current = getAutomationSettingsInternal();
  const next: AutomationSettingsInternal = {
    ...current,
    ...patch,
    metaAccessToken:
      patch.metaAccessToken !== undefined ? patch.metaAccessToken : current.metaAccessToken,
    hasMetaToken: Boolean(
      patch.metaAccessToken !== undefined ? patch.metaAccessToken : current.metaAccessToken
    ),
    updatedAt: new Date().toISOString(),
  };
  db.prepare(`
    UPDATE automation_settings
    SET enabled = ?,
        cron_expression = ?,
        timezone = ?,
        video_format = ?,
        voice_name = ?,
        privacy_status = ?,
        auto_publish_youtube = ?,
        custom_focus = ?,
        engine_mode = ?,
        business_type = ?,
        brand_name = ?,
        brand_handle = ?,
        brand_color = ?,
        brand_tone = ?,
        cta_text = ?,
        spotlight_1 = ?,
        spotlight_2 = ?,
        include_live_trends = ?,
        auto_download_local = ?,
        social_platforms_json = ?,
        social_webhook_url = ?,
        instagram_account_id = ?,
        meta_access_token = ?,
        updated_at = ?
    WHERE id = 1
  `).run(
    next.enabled ? 1 : 0,
    next.cronExpression,
    next.timezone,
    next.videoFormat,
    next.voiceName,
    next.privacyStatus,
    next.autoPublishYouTube ? 1 : 0,
    next.customFocus,
    next.engineMode,
    next.businessType,
    next.brandName,
    next.brandHandle,
    next.brandColor,
    next.brandTone,
    next.ctaText,
    next.spotlight1,
    next.spotlight2,
    next.includeLiveTrends ? 1 : 0,
    next.autoDownloadLocal ? 1 : 0,
    JSON.stringify(next.socialPlatforms),
    next.socialWebhookUrl,
    next.instagramAccountId,
    next.metaAccessToken,
    next.updatedAt
  );
  const { metaAccessToken: _hidden, ...publicSettings } = next;
  return publicSettings;
}

export function getYouTubeAuth(): YouTubeAuthRecord | null {
  const row: any = db.prepare('SELECT * FROM youtube_auth WHERE id = 1').get();
  if (!row) return null;
  return {
    channelId: row.channel_id,
    channelTitle: row.channel_title,
    channelThumbnail: row.channel_thumbnail,
    accessToken: row.access_token,
    refreshToken: row.refresh_token,
    expiryDate: row.expiry_date,
    updatedAt: row.updated_at,
  };
}

export function saveYouTubeAuth(auth: Omit<YouTubeAuthRecord, 'updatedAt'>): void {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO youtube_auth (
      id, channel_id, channel_title, channel_thumbnail, access_token, refresh_token, expiry_date, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      channel_id = excluded.channel_id,
      channel_title = excluded.channel_title,
      channel_thumbnail = excluded.channel_thumbnail,
      access_token = excluded.access_token,
      refresh_token = COALESCE(excluded.refresh_token, youtube_auth.refresh_token),
      expiry_date = excluded.expiry_date,
      updated_at = excluded.updated_at
  `).run(
    auth.channelId,
    auth.channelTitle,
    auth.channelThumbnail,
    auth.accessToken,
    auth.refreshToken,
    auth.expiryDate,
    now
  );
}

export function clearYouTubeAuth(): void {
  db.prepare('DELETE FROM youtube_auth WHERE id = 1').run();
}

function mapRunRow(row: any): PipelineRunRecord {
  return {
    id: row.id,
    runDate: row.run_date,
    triggerType: row.trigger_type,
    status: row.status,
    currentStep: row.current_step,
    stories: row.stories_json ? JSON.parse(row.stories_json) : null,
    script: row.script_json ? JSON.parse(row.script_json) : null,
    videoFilename: row.video_filename,
    durationSec: row.duration_sec,
    youtubeVideoId: row.youtube_video_id,
    youtubeUrl: row.youtube_url,
    youtubeStatus: row.youtube_status,
    socialPosts: row.social_posts_json ? JSON.parse(row.social_posts_json) : null,
    errorMessage: row.error_message,
    logs: row.logs_json ? JSON.parse(row.logs_json) : [],
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export function createPipelineRun(id: string, triggerType: 'scheduled' | 'manual'): PipelineRunRecord {
  const now = new Date().toISOString();
  const runDate = now.slice(0, 10);
  const initialLogs = [{ timestamp: now, step: 'init', message: `Started ${triggerType} daily market video pipeline.` }];
  db.prepare(`
    INSERT INTO pipeline_runs (
      id, run_date, trigger_type, status, current_step, logs_json, created_at
    ) VALUES (?, ?, ?, 'running', 'research', ?, ?)
  `).run(id, runDate, triggerType, JSON.stringify(initialLogs), now);
  return getPipelineRun(id)!;
}

export function updatePipelineRun(
  id: string,
  updates: {
    status?: 'running' | 'completed' | 'failed';
    currentStep?: string;
    stories?: any;
    script?: any;
    videoFilename?: string;
    durationSec?: number;
    youtubeVideoId?: string;
    youtubeUrl?: string;
    youtubeStatus?: string;
    errorMessage?: string;
    completedAt?: string;
    logMessage?: { step: string; message: string };
  }
): PipelineRunRecord | null {
  const existing = getPipelineRun(id);
  if (!existing) return null;

  const logs = [...existing.logs];
  if (updates.logMessage) {
    logs.push({
      timestamp: new Date().toISOString(),
      step: updates.logMessage.step,
      message: updates.logMessage.message,
    });
  }

  db.prepare(`
    UPDATE pipeline_runs
    SET status = ?,
        current_step = ?,
        stories_json = ?,
        script_json = ?,
        video_filename = ?,
        duration_sec = ?,
        youtube_video_id = ?,
        youtube_url = ?,
        youtube_status = ?,
        error_message = ?,
        logs_json = ?,
        completed_at = ?
    WHERE id = ?
  `).run(
    updates.status ?? existing.status,
    updates.currentStep ?? existing.currentStep,
    updates.stories !== undefined ? JSON.stringify(updates.stories) : (existing.stories ? JSON.stringify(existing.stories) : null),
    updates.script !== undefined ? JSON.stringify(updates.script) : (existing.script ? JSON.stringify(existing.script) : null),
    updates.videoFilename ?? existing.videoFilename,
    updates.durationSec ?? existing.durationSec,
    updates.youtubeVideoId ?? existing.youtubeVideoId,
    updates.youtubeUrl ?? existing.youtubeUrl,
    updates.youtubeStatus ?? existing.youtubeStatus,
    updates.errorMessage ?? existing.errorMessage,
    JSON.stringify(logs),
    updates.completedAt ?? existing.completedAt,
    id
  );

  return getPipelineRun(id);
}

export function getPipelineRun(id: string): PipelineRunRecord | null {
  const row: any = db.prepare('SELECT * FROM pipeline_runs WHERE id = ?').get(id);
  return row ? mapRunRow(row) : null;
}

export function listPipelineRuns(limit = 20): PipelineRunRecord[] {
  const rows: any[] = db.prepare('SELECT * FROM pipeline_runs ORDER BY created_at DESC LIMIT ?').all(limit);
  return rows.map(mapRunRow);
}

export function markStaleRunsAsFailed(): void {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE pipeline_runs
    SET status = 'failed',
        error_message = 'Server restarted while job was running.',
        completed_at = ?
    WHERE status = 'running'
  `).run(now);
}
