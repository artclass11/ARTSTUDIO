import crypto from 'crypto';
import fs from 'fs';
import { getYouTubeAuth, saveYouTubeAuth, clearYouTubeAuth } from './db.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const YOUTUBE_CHANNELS_URL = 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true';
const YOUTUBE_UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';

const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
].join(' ');

interface PendingOAuthState {
  redirectUri: string;
  expiresAt: number;
}

const pendingStates = new Map<string, PendingOAuthState>();

export function isYouTubeOAuthConfigured(): boolean {
  return Boolean(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET);
}

function resolveAllowedOrigin(clientOrigin?: string): string {
  const fallback = process.env.APP_URL || 'http://localhost:3000';
  if (!clientOrigin) return fallback.replace(/\/+$/, '');

  try {
    const parsed = new URL(clientOrigin);
    const isHttpsRunApp = parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app');
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (isHttpsRunApp || isLocalhost) {
      return parsed.origin;
    }
  } catch {
    // ignore malformed origin
  }
  return fallback.replace(/\/+$/, '');
}

export function createYouTubeAuthUrl(clientOrigin?: string): { url: string; redirectUri: string } {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET must be configured in Settings > Secrets.');
  }

  // Cleanup expired states
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt < now) pendingStates.delete(k);
  }

  const baseOrigin = resolveAllowedOrigin(clientOrigin);
  const redirectUri = `${baseOrigin}/auth/youtube/callback`;
  const state = crypto.randomBytes(24).toString('hex');

  pendingStates.set(state, {
    redirectUri,
    expiresAt: now + 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: YOUTUBE_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  return {
    url: `${GOOGLE_AUTH_URL}?${params.toString()}`,
    redirectUri,
  };
}

export async function handleYouTubeOAuthCallback(code: string, state: string): Promise<{ channelTitle: string }> {
  const pending = pendingStates.get(state);
  if (!pending || pending.expiresAt < Date.now()) {
    throw new Error('Invalid or expired OAuth state. Please restart the YouTube connection flow.');
  }
  pendingStates.delete(state);

  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Missing YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET.');
  }

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: pending.redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  const tokenData: any = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'Failed to exchange OAuth code for tokens.');
  }

  const accessToken: string = tokenData.access_token;
  const refreshToken: string | null = tokenData.refresh_token || null;
  const expiresIn: number = Number(tokenData.expires_in || 3600);
  const expiryDate = Date.now() + expiresIn * 1000;

  // Fetch connected YouTube channel metadata
  const channelRes = await fetch(YOUTUBE_CHANNELS_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const channelData: any = await channelRes.json();
  const channelItem = channelData?.items?.[0];

  const channelId = channelItem?.id || null;
  const channelTitle = channelItem?.snippet?.title || 'Connected YouTube Channel';
  const channelThumbnail = channelItem?.snippet?.thumbnails?.default?.url || null;

  saveYouTubeAuth({
    channelId,
    channelTitle,
    channelThumbnail,
    accessToken,
    refreshToken,
    expiryDate,
  });

  return { channelTitle };
}

export async function getValidYouTubeAccessToken(): Promise<string> {
  const auth = getYouTubeAuth();
  const envRefreshToken = process.env.YOUTUBE_REFRESH_TOKEN;

  const refreshToken = auth?.refreshToken || envRefreshToken;
  if (!auth?.accessToken && !refreshToken) {
    throw new Error('YouTube channel is not connected. Connect your YouTube account once to enable autonomous uploads.');
  }

  // Return cached token if still fresh (with 90s buffer)
  if (auth?.accessToken && auth.expiryDate && Date.now() < auth.expiryDate - 90_000) {
    return auth.accessToken;
  }

  if (!refreshToken) {
    throw new Error('YouTube refresh token is missing. Please reconnect your YouTube channel to grant offline access.');
  }

  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET are required to refresh YouTube access.');
  }

  const refreshRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const refreshData: any = await refreshRes.json();
  if (!refreshRes.ok || !refreshData.access_token) {
    throw new Error(
      `Failed to refresh YouTube access token: ${refreshData.error_description || refreshData.error || 'Unknown error'}`
    );
  }

  const newAccessToken: string = refreshData.access_token;
  const newExpiryDate = Date.now() + Number(refreshData.expires_in || 3600) * 1000;

  saveYouTubeAuth({
    channelId: auth?.channelId || null,
    channelTitle: auth?.channelTitle || 'YouTube Channel',
    channelThumbnail: auth?.channelThumbnail || null,
    accessToken: newAccessToken,
    refreshToken,
    expiryDate: newExpiryDate,
  });

  return newAccessToken;
}

export function getPublicYouTubeStatus() {
  const auth = getYouTubeAuth();
  return {
    configuredOAuth: isYouTubeOAuthConfigured(),
    connected: Boolean(auth?.refreshToken || auth?.accessToken || process.env.YOUTUBE_REFRESH_TOKEN),
    hasOfflineRefresh: Boolean(auth?.refreshToken || process.env.YOUTUBE_REFRESH_TOKEN),
    channelId: auth?.channelId || null,
    channelTitle: auth?.channelTitle || null,
    channelThumbnail: auth?.channelThumbnail || null,
    updatedAt: auth?.updatedAt || null,
  };
}

export function disconnectYouTube(): void {
  clearYouTubeAuth();
}

export async function uploadVideoToYouTube(params: {
  filePath: string;
  title: string;
  description: string;
  tags: string[];
  privacyStatus: 'public' | 'unlisted' | 'private';
}): Promise<{ videoId: string; url: string }> {
  const accessToken = await getValidYouTubeAccessToken();
  const stat = fs.statSync(params.filePath);

  const metadata = {
    snippet: {
      title: params.title.slice(0, 100),
      description: params.description.slice(0, 4900),
      tags: params.tags.slice(0, 15),
      categoryId: '25', // News & Politics
    },
    status: {
      privacyStatus: params.privacyStatus,
      selfDeclaredMadeForKids: false,
    },
  };

  // Step 1: Initiate resumable upload session
  const initRes = await fetch(YOUTUBE_UPLOAD_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(stat.size),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify(metadata),
  });

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`YouTube resumable upload initialization failed (${initRes.status}): ${errText}`);
  }

  const uploadLocation = initRes.headers.get('location');
  if (!uploadLocation) {
    throw new Error('YouTube did not return an upload Location header.');
  }

  // Step 2: Upload the MP4 binary
  const videoBytes = fs.readFileSync(params.filePath);
  const uploadRes = await fetch(uploadLocation, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(stat.size),
    },
    body: videoBytes,
  });

  const uploadData: any = await uploadRes.json();
  if (!uploadRes.ok || !uploadData.id) {
    throw new Error(
      `YouTube video upload failed (${uploadRes.status}): ${uploadData?.error?.message || JSON.stringify(uploadData)}`
    );
  }

  return {
    videoId: uploadData.id,
    url: `https://www.youtube.com/watch?v=${uploadData.id}`,
  };
}
