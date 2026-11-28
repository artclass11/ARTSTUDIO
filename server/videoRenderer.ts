import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import sharp from "sharp";

const execFileAsync = promisify(execFile);

export type VideoScene = {
  heading?: string;
  body?: string;
  visual?: string;
  seconds?: number;
};

export type VideoPayload = {
  title?: string;
  hook?: string;
  script?: string;
  caption?: string;
  cta?: string;
  visualDirection?: string;
  slides?: VideoScene[];
  videoScenes?: VideoScene[];
};

type RenderInput = {
  contentId: string;
  payload: VideoPayload;
  brandName: string;
  contactHandle?: string;
  accentColor?: string;
  voiceover?: Buffer;
  voiceoverExtension?: string;
  visualAssets?: Buffer[];
  outputPath: string;
};

const WIDTH = 1080;
const HEIGHT = 1920;
const FPS = 30;

function xml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function wrapText(value: string, maxChars: number): string[] {
  const paragraphs = String(value || "").split(/\n+/);
  const result: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { result.push(""); continue; }
    let line = "";
    for (const word of words) {
      if (!line) line = word;
      else if ((line + " " + word).length <= maxChars) line += " " + word;
      else { result.push(line); line = word; }
    }
    if (line) result.push(line);
  }
  return result;
}

function textBlock(value: string, x: number, y: number, maxChars: number, fontSize: number, fill: string, weight: number, lineHeight: number, anchor = "start") {
  const lines = wrapText(value, maxChars);
  return lines.map((line, index) =>
    `<text x="${x}" y="${y + index * lineHeight}" text-anchor="${anchor}" font-family="Noto Sans Devanagari, Nirmala UI, Arial, sans-serif" font-size="${fontSize}" font-weight="${weight}" fill="${fill}">${xml(line)}</text>`
  ).join("");
}

function safeColor(input?: string) {
  return /^#[0-9a-fA-F]{6}$/.test(input || "") ? input! : "#d6f17c";
}

function sceneSvg(input: RenderInput, scene: VideoScene, index: number, total: number, accent: string, photoMode = false) {
  const heading = scene.heading || input.payload.title || "A story worth sharing";
  const body = scene.body || input.payload.hook || input.payload.script || "";
  const label = index === 0 ? "A BRAND STORY" : `SCENE ${String(index + 1).padStart(2, "0")}`;
  const progressWidth = Math.round(800 * ((index + 1) / total));
  const handle = input.contactHandle ? xml(input.contactHandle) : "";
  const titleLines = wrapText(heading, 20);
  const bodyLines = wrapText(body, 29);
  const headingMarkup = textBlock(heading, 110, 760, 20, titleLines.length > 2 ? 57 : 68, "#f3f1e9", 700, 92);
  const bodyMarkup = textBlock(body, 110, 1110, 29, 39, "#c9d0c1", 450, 66);
  const isClosing = index === total - 1;
  const closing = isClosing && input.payload.cta ? textBlock(input.payload.cta, 110, 1535, 28, 33, accent, 650, 52) : "";
  const scriptLength = bodyLines.length;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#171d16"/><stop offset="52%" stop-color="#10150f"/><stop offset="100%" stop-color="#252d20"/></linearGradient>
      <radialGradient id="glow"><stop offset="0%" stop-color="${accent}" stop-opacity=".24"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>
      <pattern id="grain" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r="1" fill="#ffffff" opacity=".07"/></pattern>
    </defs>
    ${photoMode ? `<rect width="1080" height="1920" fill="#10150f" opacity=".62"/>` : `<rect width="1080" height="1920" fill="url(#bg)"/>`}
    <circle cx="870" cy="470" r="540" fill="url(#glow)"/>
    <circle cx="990" cy="1320" r="390" fill="none" stroke="${accent}" stroke-opacity=".12" stroke-width="2"/>
    <circle cx="990" cy="1320" r="300" fill="none" stroke="${accent}" stroke-opacity=".10" stroke-width="2"/>
    <path d="M-100 1250 C230 1000 550 1550 1190 1190" fill="none" stroke="${accent}" stroke-opacity=".10" stroke-width="3"/>
    <rect width="1080" height="1920" fill="url(#grain)"/>
    <text x="110" y="126" font-family="Arial,sans-serif" font-size="27" letter-spacing="6" font-weight="700" fill="${accent}">ARTSTUDIO</text>
    <text x="970" y="126" text-anchor="end" font-family="Arial,sans-serif" font-size="22" letter-spacing="3" fill="#aab39f">${xml(label)}</text>
    <rect x="110" y="172" width="860" height="3" rx="2" fill="#485342"/>
    <rect x="110" y="172" width="${progressWidth}" height="3" rx="2" fill="${accent}"/>
    <text x="110" y="390" font-family="Arial,sans-serif" font-size="25" letter-spacing="5" fill="${accent}">${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}</text>
    <text x="105" y="615" font-family="Arial,sans-serif" font-size="190" font-weight="800" fill="${accent}" opacity=".12">${String(index + 1).padStart(2, "0")}</text>
    ${headingMarkup}
    <rect x="110" y="990" width="90" height="7" rx="4" fill="${accent}"/>
    ${bodyMarkup}
    ${closing}
    <text x="110" y="1775" font-family="Arial,sans-serif" font-size="22" letter-spacing="2" fill="#8c9782">${xml(input.brandName.slice(0, 38))}</text>
    <text x="970" y="1775" text-anchor="end" font-family="Arial,sans-serif" font-size="22" fill="#8c9782">${handle}</text>
    <text x="110" y="1830" font-family="Arial,sans-serif" font-size="17" letter-spacing="3" fill="#687563">MADE WITH ARTSTUDIO · ${xml((input.payload.title || "").slice(0, 46))}</text>
  </svg>`;
}

async function requireFfmpeg() {
  const binary = process.env.FFMPEG_PATH || "ffmpeg";
  try {
    await execFileAsync(binary, ["-version"], { timeout: 10000, maxBuffer: 1024 * 1024 });
  } catch {
    throw new Error("FFmpeg is required to render MP4 videos. Install FFmpeg or set FFMPEG_PATH, then restart ARTSTUDIO.");
  }
  return binary;
}

async function mediaDuration(filePath: string) {
  const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
  try {
    const result = await execFileAsync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath], { timeout: 10000 });
    const duration = Number(result.stdout.trim());
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  } catch {
    return 0;
  }
}

function makeScenes(payload: VideoPayload): VideoScene[] {
  const supplied = Array.isArray(payload.videoScenes) && payload.videoScenes.length
    ? payload.videoScenes
    : Array.isArray(payload.slides) && payload.slides.length
      ? payload.slides
      : [];
  if (supplied.length) return supplied.slice(0, 8);

  const paragraphs = String(payload.script || payload.hook || "").split(/\n\s*\n|(?<=[.!?।])\s+/).map(part => part.trim()).filter(Boolean);
  if (!paragraphs.length) throw new Error("This draft has no video script or scenes yet. Create a Reel / Short draft first.");
  const count = Math.min(6, Math.max(3, Math.ceil(paragraphs.length / 2)));
  const chunkSize = Math.ceil(paragraphs.length / count);
  const scenes: VideoScene[] = [];
  for (let i = 0; i < paragraphs.length; i += chunkSize) {
    scenes.push({ heading: i === 0 ? (payload.hook || payload.title || "A thought to remember") : "A thought to carry forward", body: paragraphs.slice(i, i + chunkSize).join(" ") });
  }
  return scenes.slice(0, 8);
}

export async function renderShortVideo(input: RenderInput) {
  const ffmpeg = await requireFfmpeg();
  const scenes = makeScenes(input.payload);
  const accent = safeColor(input.accentColor);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "artstudio-render-"));
  const segments: string[] = [];
  try {
    const uploadedVoicePath = input.voiceover
      ? path.join(tempDir, "voiceover" + (input.voiceoverExtension || ".mp3"))
      : "";
    if (input.voiceover && uploadedVoicePath) await fs.writeFile(uploadedVoicePath, input.voiceover);

    const detectedVoiceSeconds = uploadedVoicePath ? await mediaDuration(uploadedVoicePath) : 0;
    const defaultSeconds = scenes.map(scene => Math.min(10, Math.max(4, Number(scene.seconds) || 5.5)));
    const baseTotal = defaultSeconds.reduce((sum, value) => sum + value, 0);
    const targetTotal = detectedVoiceSeconds > 0
      ? Math.min(60, Math.max(baseTotal, detectedVoiceSeconds))
      : baseTotal;
    const sceneSeconds = defaultSeconds.map(value => value * (targetTotal / baseTotal));

    for (let index = 0; index < scenes.length; index++) {
      const pngPath = path.join(tempDir, `scene-${index + 1}.png`);
      const segmentPath = path.join(tempDir, `segment-${index + 1}.mp4`);
      const photo = input.visualAssets?.length ? input.visualAssets[index % input.visualAssets.length] : undefined;
      const svg = sceneSvg(input, scenes[index], index, scenes.length, accent, Boolean(photo));
      if (photo) {
        const background = await sharp(photo).rotate().resize(WIDTH, HEIGHT, { fit: "cover", position: "centre" })
          .modulate({ brightness: 0.64, saturation: 0.86 }).png().toBuffer();
        await sharp(background).composite([{ input: Buffer.from(svg) }]).png().toFile(pngPath);
      } else {
        await sharp(Buffer.from(svg)).png().toFile(pngPath);
      }

      const duration = sceneSeconds[index];
      const filter = "zoompan=z='min(zoom+0.00055,1.055)':d=1:s=1080x1920:fps=30,format=yuv420p";
      await execFileAsync(ffmpeg, [
        "-y", "-hide_banner", "-loglevel", "error",
        "-loop", "1", "-framerate", String(FPS), "-i", pngPath,
        "-t", duration.toFixed(3), "-vf", filter,
        "-r", String(FPS), "-an", "-c:v", "libx264", "-preset", "veryfast",
        "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart", segmentPath
      ], { timeout: 120000, maxBuffer: 2 * 1024 * 1024 });
      segments.push(segmentPath);
    }

    const concatPath = path.join(tempDir, "segments.txt");
    await fs.writeFile(concatPath, segments.map(file => "file '" + file.replaceAll("'", "'\\''") + "'").join("\n") + "\n", "utf8");
    const silentPath = path.join(tempDir, "silent.mp4");
    await execFileAsync(ffmpeg, [
      "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concatPath,
      "-c", "copy", "-movflags", "+faststart", silentPath
    ], { timeout: 120000, maxBuffer: 2 * 1024 * 1024 });

    await fs.mkdir(path.dirname(input.outputPath), { recursive: true });
    const durationSeconds = sceneSeconds.reduce((sum, value) => sum + value, 0);
    if (uploadedVoicePath) {
      await execFileAsync(ffmpeg, [
        "-y", "-hide_banner", "-loglevel", "error",
        "-i", silentPath, "-i", uploadedVoicePath,
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
        "-af", "apad", "-t", durationSeconds.toFixed(3), "-movflags", "+faststart",
        input.outputPath
      ], { timeout: 120000, maxBuffer: 2 * 1024 * 1024 });
    } else {
      await fs.copyFile(silentPath, input.outputPath);
    }

    const stat = await fs.stat(input.outputPath);
    return {
      durationSeconds: Math.round(durationSeconds * 10) / 10,
      hasVoiceover: Boolean(uploadedVoicePath),
      fileBytes: stat.size,
      width: WIDTH,
      height: HEIGHT,
      fps: FPS
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function videoRendererAvailable() {
  try { await requireFfmpeg(); return true; } catch { return false; }
}
