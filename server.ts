import express from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import cron from "node-cron";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { santTukaramDemo } from "./server/demoContent.js";
import { renderShortVideo, videoRendererAvailable } from "./server/videoRenderer.js";

dotenv.config();

type ProviderKind = "openai-compatible" | "anthropic" | "google" | "ollama";
type Brand = {
  businessName: string; industry: string; description: string; audience: string;
  location: string; tone: string; language: string; goal: string; website: string;
  contactHandle: string; cta: string; primaryColor: string; offers: string;
};
type ProviderRow = {
  id: string; name: string; kind: ProviderKind; base_url: string; model: string;
  key_enc: string; key_iv: string; key_tag: string; created_at: string;
};

const app = express();
const PORT = Number(process.env.PORT || 3000);
const dataDir = path.resolve(process.cwd(), "data");
fs.mkdirSync(dataDir, { recursive: true });
const dbPath = process.env.ARTSTUDIO_DB_PATH || path.join(dataDir, "artstudio.db");
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS brand_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_providers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
    base_url TEXT NOT NULL, model TEXT NOT NULL,
    key_enc TEXT NOT NULL, key_iv TEXT NOT NULL, key_tag TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mcp_servers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL,
    token_enc TEXT NOT NULL DEFAULT '', token_iv TEXT NOT NULL DEFAULT '',
    token_tag TEXT NOT NULL DEFAULT '', tools_json TEXT NOT NULL DEFAULT '[]',
    checked_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS content_items (
    id TEXT PRIMARY KEY, platform TEXT NOT NULL, format TEXT NOT NULL,
    brief TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL, scheduled_at TEXT, published_at TEXT,
    platform_url TEXT, platform_post_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
  );
  CREATE TABLE IF NOT EXISTS video_renders (
    content_id TEXT PRIMARY KEY REFERENCES content_items(id) ON DELETE CASCADE,
    video_url TEXT NOT NULL,
    duration_seconds REAL NOT NULL,
    has_voiceover INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

const defaultBrand: Brand = {
  businessName: "Your business",
  industry: "Local business",
  description: "Tell ARTSTUDIO what your business does and what makes it special.",
  audience: "People who may need your products or services",
  location: "",
  tone: "Friendly and clear",
  language: "English",
  goal: "Get more enquiries",
  website: "",
  contactHandle: "@amormagics",
  cta: "Message us to learn more",
  primaryColor: "#d6f17c",
  offers: ""
};
const savedBrand = db.prepare("SELECT payload FROM brand_profile WHERE id = 1").get() as {payload:string} | undefined;
if (!savedBrand) {
  db.prepare("INSERT INTO brand_profile (id, payload, updated_at) VALUES (1, ?, ?)").run(JSON.stringify(defaultBrand), new Date().toISOString());
}

let cachedEncryptionKey: Buffer | null = null;

function encryptionKey(): Buffer {
  if (cachedEncryptionKey) return cachedEncryptionKey;
  const configured = process.env.APP_ENCRYPTION_KEY || "";
  if (configured) {
    if (!/^[a-fA-F0-9]{64}$/.test(configured)) {
      throw new Error("APP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters.");
    }
    cachedEncryptionKey = Buffer.from(configured, "hex");
    return cachedEncryptionKey;
  }

  // A private local key makes first-run setup frictionless in Codespaces and locally.
  const keyPath = path.join(dataDir, ".encryption-key");
  try {
    const existing = fs.readFileSync(keyPath, "utf8").trim();
    if (!/^[a-fA-F0-9]{64}$/.test(existing)) {
      throw new Error("The local encryption key is invalid. Restore data/.encryption-key or configure APP_ENCRYPTION_KEY.");
    }
    cachedEncryptionKey = Buffer.from(existing, "hex");
    return cachedEncryptionKey;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const generated = crypto.randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(keyPath, generated + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return encryptionKey();
    throw error;
  }
  cachedEncryptionKey = Buffer.from(generated, "hex");
  return cachedEncryptionKey;
}

// Create or validate the encryption key during server startup.
encryptionKey();
function seal(value: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { enc: encrypted.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}
function unseal(enc: string, iv: string, tag: string): string {
  if (!enc) return "";
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(enc, "base64")), decipher.final()]).toString("utf8");
}
function getBrand(): Brand {
  const row = db.prepare("SELECT payload FROM brand_profile WHERE id = 1").get() as {payload:string};
  return { ...defaultBrand, ...JSON.parse(row.payload) };
}
function jsonError(res: express.Response, error: unknown, status = 400) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  return res.status(status).json({ error: message });
}
function getProvider(id: string): ProviderRow {
  const row = db.prepare("SELECT * FROM ai_providers WHERE id = ?").get(id) as ProviderRow | undefined;
  if (!row) throw new Error("AI provider not found. Add a provider in AI & tools first.");
  return row;
}
function providerKey(row: ProviderRow) {
  return unseal(row.key_enc, row.key_iv, row.key_tag);
}

async function readProviderResponse(response: Response) {
  const text = await response.text();
  if (!response.ok) throw new Error("AI provider returned " + response.status + ": " + text.slice(0, 500));
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error("AI provider returned an unreadable response."); }
  return data;
}
async function generateWithProvider(row: ProviderRow, system: string, prompt: string): Promise<string> {
  const key = providerKey(row);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    if (row.kind === "anthropic") {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: row.model, max_tokens: 2600, system, messages: [{ role: "user", content: prompt }] })
      });
      const data = await readProviderResponse(response);
      return (data.content || []).filter((part:any) => part.type === "text").map((part:any) => part.text).join("\n");
    }
    if (row.kind === "google") {
      const model = encodeURIComponent(row.model);
      const endpoint = row.base_url || "https://generativelanguage.googleapis.com/v1beta";
      const response = await fetch(endpoint.replace(/\/$/, "") + "/models/" + model + ":generateContent?key=" + encodeURIComponent(key), {
        method: "POST", signal: controller.signal, headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.75, maxOutputTokens: 2600, responseMimeType: "application/json" }
        })
      });
      const data = await readProviderResponse(response);
      return (data.candidates?.[0]?.content?.parts || []).map((part:any) => part.text || "").join("\n");
    }
    const defaultBase = row.kind === "ollama" ? "http://127.0.0.1:11434/v1" : "https://api.openai.com/v1";
    const base = (row.base_url || defaultBase).replace(/\/$/, "");
    const endpoint = base.endsWith("/chat/completions") ? base : base + "/chat/completions";
    const headers: Record<string,string> = { "content-type": "application/json" };
    if (key) headers.Authorization = "Bearer " + key;
    const response = await fetch(endpoint, {
      method: "POST", signal: controller.signal, headers,
      body: JSON.stringify({
        model: row.model, temperature: 0.75,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }]
      })
    });
    const data = await readProviderResponse(response);
    return data.choices?.[0]?.message?.content || "";
  } finally {
    clearTimeout(timeout);
  }
}

function extractJson(text: string): any {
  const cleaned = text.trim().replace(/^\s*\x60\x60\x60(?:json)?/i, "").replace(/\x60\x60\x60\s*$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The model did not return the requested structured content. Try another model or simplify the brief.");
  return JSON.parse(cleaned.slice(start, end + 1));
}
function contentSystem(brand: Brand, format: string, platform: string) {
  return [
    "You are ARTSTUDIO, a thoughtful brand content director for small and growing businesses.",
    "Create useful, specific, publish-ready content. Do not invent prices, product specifications, testimonials, awards, guarantees, statistics or claims.",
    "Use the supplied brand profile as the source of truth. If critical details are missing, use clear neutral wording rather than making assumptions.",
    "Write for the selected platform and format. Make the opening strong and human. Avoid generic AI phrases, empty hype and excessive emoji.",
    "Follow the chosen language. Keep the CTA natural and use the brand's CTA/contact information where it fits.",
    "For medical, financial, legal or safety-related businesses, avoid guarantees and unsupported advice; use factual, cautious language.",
    "Return ONLY valid JSON with this schema: {title:string, hook:string, caption:string, hashtags:string[], cta:string, script:string, visualDirection:string, slides:{heading:string,body:string}[]}.",
    "For carousel, create 5 to 7 slides. For a reel or short video, write a spoken script and visual direction. For a single post or story, slides may be empty.",
    "Brand profile: " + JSON.stringify(brand),
    "Requested platform: " + platform + ". Requested format: " + format + "."
  ].join("\n");
}
async function connectMcp(url: string, bearerToken = "") {
  const parsed = new URL(url);
  const local = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    throw new Error("MCP endpoints must use HTTPS. HTTP is allowed only for localhost testing.");
  }
  const client = new Client({ name: "ARTSTUDIO", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(parsed, {
    requestInit: { headers: bearerToken ? { Authorization: "Bearer " + bearerToken } : {} }
  });
  await client.connect(transport);
  return { client, transport };
}
async function publishViaBridge(item: any) {
  const endpoint = process.env.SOCIAL_PUBLISH_WEBHOOK_URL;
  if (!endpoint) throw new Error("Publishing is not connected yet. Set SOCIAL_PUBLISH_WEBHOOK_URL to your approved publishing bridge.");
  const url = new URL(endpoint);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
    throw new Error("The publishing bridge must use HTTPS (localhost is allowed for testing).");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(endpoint, {
      method: "POST", signal: controller.signal,
      headers: {
        "content-type": "application/json",
        ...(process.env.SOCIAL_PUBLISH_WEBHOOK_TOKEN ? { Authorization: "Bearer " + process.env.SOCIAL_PUBLISH_WEBHOOK_TOKEN } : {})
      },
      body: JSON.stringify({
        event: "artstudio.publish",
        contentId: item.id,
        workspaceId: "local",
        platform: item.platform,
        format: item.format,
        brief: item.brief,
        payload: JSON.parse(item.payload_json),
        brand: getBrand()
      })
    });
    const bodyText = await response.text();
    let body: any = {};
    try { body = JSON.parse(bodyText); } catch {}
    if (!response.ok) throw new Error("Publishing bridge returned " + response.status + ": " + bodyText.slice(0, 300));
    return body;
  } finally {
    clearTimeout(timer);
  }
}

app.use(express.json({ limit: "35mb" }));
app.use("/media", express.static(path.join(dataDir, "media"), { maxAge: "1h" }));
app.get("/api/health", (_req, res) => res.json({
  ok: true, app: "ARTSTUDIO", version: "0.1.0",
  encryptionConfigured: true,
  encryptionKeyStorage: process.env.APP_ENCRYPTION_KEY ? "environment" : "local-file",
  publishingConfigured: Boolean(process.env.SOCIAL_PUBLISH_WEBHOOK_URL)
}));

app.get("/api/brand", (_req, res) => res.json(getBrand()));
app.put("/api/brand", (req, res) => {
  try {
    const allowed = Object.keys(defaultBrand) as (keyof Brand)[];
    const next = { ...getBrand() };
    for (const key of allowed) {
      if (typeof req.body?.[key] === "string") (next as any)[key] = String(req.body[key]).slice(0, 2500);
    }
    db.prepare("UPDATE brand_profile SET payload = ?, updated_at = ? WHERE id = 1").run(JSON.stringify(next), new Date().toISOString());
    res.json(next);
  } catch (error) { jsonError(res, error, 500); }
});

app.get("/api/providers", (_req, res) => {
  const rows = db.prepare("SELECT id, name, kind, base_url, model, created_at FROM ai_providers ORDER BY created_at DESC").all();
  res.json(rows);
});
app.post("/api/providers", (req, res) => {
  try {
    const { name, kind, baseUrl = "", model, apiKey = "" } = req.body || {};
    const allowed: ProviderKind[] = ["openai-compatible", "anthropic", "google", "ollama"];
    if (!name || !model || !allowed.includes(kind)) throw new Error("Enter a provider name, supported provider type and model name.");
    if (kind !== "ollama" && !apiKey) throw new Error("An API key is required for this provider.");
    const secret = seal(String(apiKey));
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO ai_providers (id,name,kind,base_url,model,key_enc,key_iv,key_tag,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, String(name).slice(0,80), kind, String(baseUrl).slice(0,400), String(model).slice(0,160), secret.enc, secret.iv, secret.tag, new Date().toISOString());
    res.status(201).json({ id, name, kind, base_url: baseUrl, model, created_at: new Date().toISOString() });
  } catch (error) { jsonError(res, error); }
});
app.post("/api/providers/:id/test", async (req, res) => {
  try {
    const row = getProvider(req.params.id);
    const reply = await generateWithProvider(row, "Reply with the exact text ARTSTUDIO_READY and nothing else.", "Connection test");
    res.json({ ok: reply.toUpperCase().includes("ARTSTUDIO_READY"), model: row.model, reply: reply.slice(0,120) });
  } catch (error) { jsonError(res, error, 502); }
});
app.delete("/api/providers/:id", (req, res) => {
  db.prepare("DELETE FROM ai_providers WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

app.get("/api/mcp", (_req, res) => {
  const rows = db.prepare("SELECT id,name,url,tools_json,checked_at FROM mcp_servers ORDER BY checked_at DESC").all() as any[];
  res.json(rows.map(row => ({ ...row, tools: JSON.parse(row.tools_json) })));
});
app.post("/api/mcp/connect", async (req, res) => {
  let connection: {client:Client;transport:StreamableHTTPClientTransport} | undefined;
  try {
    const { name, url, bearerToken = "" } = req.body || {};
    if (!name || !url) throw new Error("Enter a connection name and MCP server URL.");
    const validated = new URL(String(url));
    connection = await connectMcp(validated.toString(), String(bearerToken));
    const { tools } = await connection.client.listTools();
    const id = crypto.randomUUID();
    let token = { enc: "", iv: "", tag: "" };
    if (bearerToken) token = seal(String(bearerToken));
    db.prepare("INSERT INTO mcp_servers (id,name,url,token_enc,token_iv,token_tag,tools_json,checked_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, String(name).slice(0,80), validated.toString(), token.enc, token.iv, token.tag, JSON.stringify(tools.map((tool:any) => ({name:tool.name,description:tool.description || "",inputSchema:tool.inputSchema || {}}))), new Date().toISOString());
    res.status(201).json({ id, name, url: validated.toString(), tools });
  } catch (error) { jsonError(res, error, 502); }
  finally { if (connection) { try { await connection.client.close(); } catch {} } }
});
app.post("/api/mcp/:id/call", async (req, res) => {
  let connection: {client:Client;transport:StreamableHTTPClientTransport} | undefined;
  try {
    const row = db.prepare("SELECT * FROM mcp_servers WHERE id = ?").get(req.params.id) as any;
    if (!row) throw new Error("MCP server not found.");
    const token = row.token_enc ? unseal(row.token_enc, row.token_iv, row.token_tag) : "";
    connection = await connectMcp(row.url, token);
    const result = await connection.client.callTool({ name: String(req.body?.toolName || ""), arguments: req.body?.arguments || {} });
    res.json(result);
  } catch (error) { jsonError(res, error, 502); }
  finally { if (connection) { try { await connection.client.close(); } catch {} } }
});
app.delete("/api/mcp/:id", (req, res) => {
  db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// Curated Marathi demo content sourced from the Sant Tukaram Gatha.
app.get("/api/demo/sant-tukaram", (_req, res) => {
  res.json({
    source: santTukaramDemo.source,
    brand: santTukaramDemo.brand,
    items: santTukaramDemo.items.map(({ id, platform, format, brief, payload }) => ({ id, platform, format, brief, payload }))
  });
});

app.post("/api/demo/sant-tukaram/load", (_req, res) => {
  try {
    const currentBrand = getBrand();
    const useDemoBrand = !currentBrand.businessName || currentBrand.businessName === "Your business";
    if (useDemoBrand) {
      db.prepare("UPDATE brand_profile SET payload = ?, updated_at = ? WHERE id = 1")
        .run(JSON.stringify(santTukaramDemo.brand), new Date().toISOString());
    }
    const insert = db.prepare("INSERT OR IGNORE INTO content_items (id, platform, format, brief, payload_json, status, created_at) VALUES (?, ?, ?, ?, ?, 'draft', ?)");
    const now = new Date().toISOString();
    const addMany = db.transaction(() => santTukaramDemo.items.forEach(item => {
      insert.run(item.id, item.platform, item.format, item.brief, JSON.stringify(item.payload), now);
    }));
    addMany();
    const ids = santTukaramDemo.items.map(item => item.id);
    const rows = db.prepare("SELECT * FROM content_items WHERE id IN (?, ?, ?, ?) ORDER BY created_at DESC")
      .all(...ids) as any[];
    res.status(201).json({
      ok: true,
      brandApplied: useDemoBrand,
      created: rows.map(row => ({ ...row, payload: JSON.parse(row.payload_json) })),
      message: "Sant Tukaram demo drafts are ready. Review every draft before publishing."
    });
  } catch (error) { jsonError(res, error, 500); }
});

app.post("/api/content/generate", async (req, res) => {
  try {
    const { providerId, brief, platform = "Instagram", format = "post" } = req.body || {};
    if (!providerId || !brief || !String(brief).trim()) throw new Error("Choose an AI model and describe what you want to create.");
    const row = getProvider(String(providerId));
    const brand = getBrand();
    const prompt = "Create content for this business brief: " + String(brief).slice(0,3000) +
      "\nMake the content specific to the business and audience. Do not make up facts or offers.";
    const raw = await generateWithProvider(row, contentSystem(brand, String(format), String(platform)), prompt);
    const payload = extractJson(raw);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare("INSERT INTO content_items (id,platform,format,brief,payload_json,status,created_at) VALUES (?,?,?,?,?,'draft',?)")
      .run(id, String(platform), String(format), String(brief).slice(0,3000), JSON.stringify(payload), now);
    res.status(201).json({ id, platform, format, brief, payload, status: "draft", created_at: now, model: row.model });
  } catch (error) { jsonError(res, error, 502); }
});
app.get("/api/content", (_req, res) => {
  const rows = db.prepare(`
    SELECT c.*, r.video_url AS rendered_video_url, r.duration_seconds AS video_duration,
           r.has_voiceover AS has_voiceover
    FROM content_items c LEFT JOIN video_renders r ON r.content_id = c.id
    ORDER BY c.created_at DESC LIMIT 100
  `).all() as any[];
  res.json(rows.map(row => ({ ...row, has_voiceover: Boolean(row.has_voiceover), payload: JSON.parse(row.payload_json) })));
});

app.get("/api/video/status", async (_req, res) => {
  res.json({ available: await videoRendererAvailable(), format: "MP4", resolution: "1080x1920", audio: "optional uploaded voiceover" });
});

app.post("/api/content/:id/render-video", async (req, res) => {
  try {
    const item = db.prepare("SELECT * FROM content_items WHERE id = ?").get(req.params.id) as any;
    if (!item) throw new Error("Content draft not found.");
    if (!["reel", "short", "video"].includes(String(item.format).toLowerCase())) {
      throw new Error("Only Reel / Short video drafts can be rendered. Change the content format to Reel / Short first.");
    }

    let voiceover: Buffer | undefined;
    let voiceoverExtension = ".mp3";
    const visualAssets: Buffer[] = [];
    const visualDataUrls = Array.isArray(req.body?.visualDataUrls) ? req.body.visualDataUrls.slice(0, 8) : [];
    let visualBytes = 0;
    for (const visualDataUrl of visualDataUrls) {
      if (typeof visualDataUrl !== "string" || visualDataUrl.length > 11_200_000) throw new Error("Each image must be under 8 MB.");
      const visualMatch = visualDataUrl.match(/^data:image\\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
      if (!visualMatch) throw new Error("Use JPG, PNG or WebP images for video visuals.");
      const imageBytes = Buffer.from(visualMatch[2], "base64");
      visualBytes += imageBytes.length;
      if (visualBytes > 24 * 1024 * 1024) throw new Error("Keep all selected images under 24 MB in total.");
      visualAssets.push(imageBytes);
    }
    const dataUrl = typeof req.body?.voiceoverDataUrl === "string" ? req.body.voiceoverDataUrl : "";
    if (dataUrl) {
      if (dataUrl.length > 33_500_000) throw new Error("Voiceover is too large. Keep the recording under 24 MB.");
      const match = dataUrl.match(/^data:audio\/(wav|mpeg|mp4|x-m4a|ogg|webm);base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) throw new Error("Use an MP3, WAV, M4A, OGG or WebM audio file for narration.");
      voiceover = Buffer.from(match[2], "base64");
      if (voiceover.length > 24 * 1024 * 1024) throw new Error("Voiceover is too large. Keep the recording under 24 MB.");
      const extensionByType: Record<string, string> = { wav: ".wav", mpeg: ".mp3", mp4: ".m4a", "x-m4a": ".m4a", ogg: ".ogg", webm: ".webm" };
      voiceoverExtension = extensionByType[match[1].toLowerCase()] || ".mp3";
    }

    const payload = JSON.parse(item.payload_json);
    const brand = getBrand();
    const filename = String(req.params.id).replace(/[^a-zA-Z0-9_-]/g, "_") + ".mp4";
    const outputPath = path.join(dataDir, "media", "videos", filename);
    const rendered = await renderShortVideo({
      contentId: item.id,
      payload,
      brandName: brand.businessName || "Your brand",
      contactHandle: brand.contactHandle,
      accentColor: brand.primaryColor,
      voiceover,
      voiceoverExtension,
      visualAssets,
      outputPath
    });
    const videoUrl = "/media/videos/" + filename;
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO video_renders (content_id, video_url, duration_seconds, has_voiceover, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(content_id) DO UPDATE SET video_url=excluded.video_url,
      duration_seconds=excluded.duration_seconds, has_voiceover=excluded.has_voiceover, created_at=excluded.created_at`)
      .run(item.id, videoUrl, rendered.durationSeconds, rendered.hasVoiceover ? 1 : 0, now);
    res.json({ ok: true, videoUrl, ...rendered, createdAt: now });
  } catch (error) { jsonError(res, error, 500); }
});
app.post("/api/content/:id/schedule", (req, res) => {
  try {
    const scheduledAt = new Date(String(req.body?.scheduledAt || ""));
    if (Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) throw new Error("Choose a future date and time.");
    const result = db.prepare("UPDATE content_items SET status='scheduled', scheduled_at=?, last_error=NULL WHERE id=? AND status IN ('draft','waiting_for_connection','awaiting_confirmation')")
      .run(scheduledAt.toISOString(), req.params.id);
    if (!result.changes) throw new Error("This content could not be scheduled. Refresh the list and try again.");
    res.json({ ok: true, scheduledAt: scheduledAt.toISOString() });
  } catch (error) { jsonError(res, error); }
});
async function publishItem(id: string) {
  const item = db.prepare("SELECT * FROM content_items WHERE id = ?").get(id) as any;
  if (!item) throw new Error("Content not found.");
  db.prepare("UPDATE content_items SET status='publishing', last_error=NULL WHERE id=?").run(id);
  try {
    const result = await publishViaBridge(item);
    if (result?.status === "sent" && (result.platformPostId || result.platformUrl)) {
      db.prepare("UPDATE content_items SET status='sent', published_at=?, platform_url=?, platform_post_id=?, last_error=NULL WHERE id=?")
        .run(new Date().toISOString(), result.platformUrl || null, result.platformPostId || null, id);
      return { status: "sent", platformUrl: result.platformUrl || null, platformPostId: result.platformPostId || null };
    }
    db.prepare("UPDATE content_items SET status='awaiting_confirmation', last_error=? WHERE id=?")
      .run("Bridge accepted the request but did not return verified sent status and a platform reference.", id);
    return { status: "awaiting_confirmation", details: result };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Publishing failed";
    db.prepare("UPDATE content_items SET status='waiting_for_connection', attempts=attempts+1, last_error=? WHERE id=?").run(message, id);
    throw error;
  }
}
app.post("/api/content/:id/publish", async (req, res) => {
  try {
    const result = await publishItem(req.params.id);
    res.status(result.status === "sent" ? 200 : 202).json(result);
  } catch (error) { jsonError(res, error, 502); }
});
app.get("/api/publishing/status", (_req, res) => res.json({
  configured: Boolean(process.env.SOCIAL_PUBLISH_WEBHOOK_URL),
  mode: "webhook-bridge",
  confirmationRule: "Only a bridge response with status=sent and a platform post ID or URL is recorded as sent."
}));

async function runDuePosts() {
  const now = new Date().toISOString();
  const due = db.prepare("SELECT id FROM content_items WHERE status='scheduled' AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT 10").all(now) as {id:string}[];
  for (const item of due) {
    const locked = db.prepare("UPDATE content_items SET status='publishing' WHERE id=? AND status='scheduled'").run(item.id);
    if (!locked.changes) continue;
    try {
      const row = db.prepare("SELECT * FROM content_items WHERE id=?").get(item.id) as any;
      const result = await publishViaBridge(row);
      if (result?.status === "sent" && (result.platformPostId || result.platformUrl)) {
        db.prepare("UPDATE content_items SET status='sent',published_at=?,platform_url=?,platform_post_id=?,last_error=NULL WHERE id=?")
          .run(new Date().toISOString(), result.platformUrl || null, result.platformPostId || null, item.id);
      } else {
        db.prepare("UPDATE content_items SET status='awaiting_confirmation',last_error=? WHERE id=?")
          .run("The bridge did not confirm publication.", item.id);
      }
    } catch (error) {
      db.prepare("UPDATE content_items SET status='waiting_for_connection',attempts=attempts+1,last_error=? WHERE id=?")
        .run(error instanceof Error ? error.message : "Publishing failed", item.id);
    }
  }
}
cron.schedule("* * * * *", () => { void runDuePosts(); });

async function start() {
  if (process.env.NODE_ENV === "production") {
    app.use(express.static(path.resolve(process.cwd(), "dist")));
    app.get("*", (_req, res) => res.sendFile(path.resolve(process.cwd(), "dist/index.html")));
  } else {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: "spa" });
    app.use(vite.middlewares);
  }
  app.listen(PORT, "0.0.0.0", () => console.log("ARTSTUDIO is running on http://localhost:" + PORT));
}
start().catch(error => { console.error(error); process.exit(1); });
