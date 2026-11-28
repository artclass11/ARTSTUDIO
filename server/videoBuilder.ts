import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import { VIDEOS_DIR } from './db.js';

const execFileAsync = promisify(execFile);

export interface StorySegment {
  rank: number;
  ticker: string;
  companyName: string;
  priceChangePct: string;
  isPositive: boolean;
  metricLabel: string;
  metricValue: string;
  headline: string;
  summaryPoints: string[];
  chartPoints: number[];
  narration: string;
}

export interface DailyStoryboard {
  marketDate: string;
  marketPulse: string;
  youtubeTitle: string;
  youtubeDescription: string;
  youtubeTags: string[];
  sources: { title: string; uri: string }[];
  intro: {
    headline: string;
    subheadline: string;
    narration: string;
  };
  story1: StorySegment;
  story2: StorySegment;
  outro: {
    headline: string;
    narration: string;
  };
}

function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = String(text ?? '').trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + ' ' + word).length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function findHeadlessChromeBinary(): string | undefined {
  if (process.env.HYPERFRAMES_BROWSER_PATH && fs.existsSync(process.env.HYPERFRAMES_BROWSER_PATH)) {
    return process.env.HYPERFRAMES_BROWSER_PATH;
  }
  const msPlaywrightDir = '/ms-playwright';
  if (fs.existsSync(msPlaywrightDir)) {
    try {
      const dirs = fs.readdirSync(msPlaywrightDir);
      for (const d of dirs) {
        if (d.startsWith('chromium_headless_shell')) {
          const candidate = path.join(msPlaywrightDir, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    } catch {
      // ignore scan error
    }
  }
  return undefined;
}

async function getWavDurationSeconds(wavPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      wavPath,
    ]);
    const parsed = parseFloat(stdout.trim());
    if (!Number.isNaN(parsed) && parsed > 0.5) return parsed;
  } catch {
    // Fallback to WAV byte length calculation (44.1kHz stereo 16-bit = 176400 bytes/sec)
  }
  const stat = fs.statSync(wavPath);
  return Math.max(2.0, (stat.size - 44) / 176400);
}

async function generateAmbientUnderscoreWav(outputPath: string, durationSec: number): Promise<void> {
  // 100% copyright-free deterministic soft ambient broadcast underscore (sub-pad + gentle pulse)
  const expr =
    '0.28*sin(2*PI*55*t)+0.18*sin(2*PI*110*t)+0.14*sin(2*PI*164.81*t)+0.10*sin(2*PI*220*t)*(0.65+0.35*sin(2*PI*1.5*t))';
  await execFileAsync('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `aevalsrc=${expr}:s=44100:d=${durationSec.toFixed(2)}`,
    '-af',
    'lowpass=f=360,volume=0.35',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    outputPath,
  ]);
}

interface CaptionCue {
  id: string;
  start: number;
  duration: number;
  text: string;
}

function buildCaptionCues(
  segments: { start: number; speakDur: number; narration: string }[]
): CaptionCue[] {
  const cues: CaptionCue[] = [];
  let cueIndex = 0;

  for (const seg of segments) {
    const words = String(seg.narration || '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    const chunkSize = 5;
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += chunkSize) {
      chunks.push(words.slice(i, i + chunkSize).join(' '));
    }

    const totalChars = chunks.reduce((acc, c) => acc + c.length, 0) || 1;
    let cursor = seg.start;

    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx];
      const share = (chunk.length / totalChars) * seg.speakDur;
      const dur = Math.max(0.65, Number(share.toFixed(2)));
      cues.push({
        id: `cap-${cueIndex++}`,
        start: Number(cursor.toFixed(2)),
        duration: dur,
        text: chunk,
      });
      cursor += dur;
    }
  }
  return cues;
}

function computeChartGeometry(points: number[], width: number, height: number) {
  const clean = (points && points.length >= 2 ? points : [100, 101.2, 100.8, 102.4, 103.1, 102.9, 104.5]).map(Number);
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const range = max - min || 1;
  const padX = 28;
  const padY = 28;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const coords = clean.map((val, idx) => ({
    x: padX + (idx / (clean.length - 1)) * innerW,
    y: padY + innerH - ((val - min) / range) * innerH,
    val,
  }));

  const linePath = coords
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - 6).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - 6).toFixed(1)} Z`;

  let pathLen = 0;
  for (let i = 1; i < coords.length; i++) {
    const dx = coords[i].x - coords[i - 1].x;
    const dy = coords[i].y - coords[i - 1].y;
    pathLen += Math.hypot(dx, dy);
  }
  pathLen = Math.ceil(pathLen + 40);

  return {
    coords,
    linePath,
    areaPath,
    pathLen,
    firstY: coords[0].y,
    last: coords[coords.length - 1],
    minVal: min,
    maxVal: max,
  };
}

function parseNumericPct(pctStr: string): number {
  const num = parseFloat(String(pctStr || '0').replace(/[^0-9.-]/g, ''));
  return Number.isNaN(num) ? 0 : num;
}

function parseNumericPrice(valStr: string): number | null {
  const match = String(valStr || '').match(/[\d,.]+/);
  if (!match) return null;
  const num = parseFloat(match[0].replace(/,/g, ''));
  return Number.isNaN(num) ? null : num;
}

function buildHyperframesHtml(params: {
  storyboard: DailyStoryboard;
  width: number;
  height: number;
  durations: [number, number, number, number];
  rawDurs: [number, number, number, number];
  hasBgm: boolean;
}): string {
  const { storyboard, width, height, durations, rawDurs, hasBgm } = params;
  const isVertical = height > width;

  const [d0, d1, d2, d3] = durations;
  const s0 = 0;
  const s1 = Number(d0.toFixed(2));
  const s2 = Number((d0 + d1).toFixed(2));
  const s3 = Number((d0 + d1 + d2).toFixed(2));
  const totalDur = Number((d0 + d1 + d2 + d3).toFixed(2));

  const captions = buildCaptionCues([
    { start: s0 + 0.05, speakDur: rawDurs[0], narration: storyboard.intro.narration },
    { start: s1 + 0.1, speakDur: rawDurs[1], narration: storyboard.story1.narration },
    { start: s2 + 0.1, speakDur: rawDurs[2], narration: storyboard.story2.narration },
    { start: s3 + 0.1, speakDur: rawDurs[3], narration: storyboard.outro.narration },
  ]);

  const pulseItems = storyboard.marketPulse
    .split('·')
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 3);

  const chartW = isVertical ? 820 : 760;
  const chartH = isVertical ? 280 : 320;
  const c1 = computeChartGeometry(storyboard.story1.chartPoints, chartW, chartH);
  const c2 = computeChartGeometry(storyboard.story2.chartPoints, chartW, chartH);

  const s1PctNum = parseNumericPct(storyboard.story1.priceChangePct);
  const s2PctNum = parseNumericPct(storyboard.story2.priceChangePct);
  const s1PriceNum = parseNumericPrice(storyboard.story1.metricValue);
  const s2PriceNum = parseNumericPrice(storyboard.story2.metricValue);

  const tickerTapeText = [
    storyboard.marketPulse,
    `${storyboard.story1.ticker} ${storyboard.story1.priceChangePct} (${storyboard.story1.metricValue})`,
    `${storyboard.story2.ticker} ${storyboard.story2.priceChangePct} (${storyboard.story2.metricValue})`,
    `ASET DAILY MARKET BRIEF`,
    storyboard.marketDate,
  ]
    .filter(Boolean)
    .join('   //   ');

  const renderStoryMarkup = (
    story: StorySegment,
    prefix: string,
    chart: ReturnType<typeof computeChartGeometry>,
    sceneStart: number,
    sceneDur: number
  ) => {
    const accent = story.isPositive ? '#10b981' : '#ef4444';
    const accentBg = story.isPositive ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)';
    const accentBorder = story.isPositive ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)';
    const bullets = (story.summaryPoints || []).slice(0, 3);

    return `
      <section id="scene-${prefix}" class="clip scene" data-start="${sceneStart}" data-duration="${sceneDur}" data-track-index="1">
        <div id="${prefix}-inner" class="scene-inner ${isVertical ? 'layout-vertical' : 'layout-wide'}">
          <div class="story-header">
            <div class="story-id-group">
              <div class="story-rank-tag">TOP STORY 0${story.rank} / 02</div>
              <div id="${prefix}-ticker" class="story-ticker">${escapeHtml(story.ticker)}</div>
              <div class="story-company">${escapeHtml(story.companyName)}</div>
            </div>
            <div id="${prefix}-stat-pill" class="stat-pill" style="background:${accentBg};border-color:${accentBorder};">
              <div id="${prefix}-pct" class="stat-pct" style="color:${accent};">${escapeHtml(story.priceChangePct)}</div>
              <div id="${prefix}-price" class="stat-price">${escapeHtml(story.metricLabel)}: ${escapeHtml(story.metricValue)}</div>
            </div>
          </div>

          <h2 id="${prefix}-headline" class="story-headline">${escapeHtml(story.headline)}</h2>

          <div class="${isVertical ? 'vertical-body' : 'wide-body'}">
            <div id="${prefix}-chart-card" class="chart-card">
              <div class="chart-card-head">
                <span class="chart-label">7-SESSION PRICE TRAJECTORY</span>
                <span class="chart-range">LOW $${chart.minVal.toFixed(2)} · HIGH $${chart.maxVal.toFixed(2)}</span>
              </div>
              <svg width="${chartW}" height="${chartH}" viewBox="0 0 ${chartW} ${chartH}" class="chart-svg">
                <defs>
                  <linearGradient id="${prefix}-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="${accent}" stop-opacity="0.38" />
                    <stop offset="100%" stop-color="${accent}" stop-opacity="0.01" />
                  </linearGradient>
                </defs>
                <line x1="20" y1="${chartH * 0.33}" x2="${chartW - 20}" y2="${chartH * 0.33}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="6 6" />
                <line x1="20" y1="${chartH * 0.66}" x2="${chartW - 20}" y2="${chartH * 0.66}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="6 6" />
                <line x1="20" y1="${chart.firstY.toFixed(1)}" x2="${chartW - 20}" y2="${chart.firstY.toFixed(1)}" stroke="rgba(255,255,255,0.18)" stroke-dasharray="4 6" stroke-width="1.5" />
                <path id="${prefix}-area" d="${chart.areaPath}" fill="url(#${prefix}-grad)" />
                <path id="${prefix}-line" d="${chart.linePath}" fill="none" stroke="${accent}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${chart.pathLen}" stroke-dashoffset="${chart.pathLen}" />
                <circle id="${prefix}-dot-ring" cx="${chart.last.x.toFixed(1)}" cy="${chart.last.y.toFixed(1)}" r="18" fill="${accent}" fill-opacity="0.25" />
                <circle id="${prefix}-dot" cx="${chart.last.x.toFixed(1)}" cy="${chart.last.y.toFixed(1)}" r="9" fill="${accent}" stroke="#05070a" stroke-width="3" />
              </svg>
            </div>

            <div class="drivers-stack">
              ${bullets
                .map(
                  (pt, idx) => `
                  <div id="${prefix}-card-${idx}" class="driver-card">
                    <div class="driver-num" style="color:${accent};">0${idx + 1}</div>
                    <div class="driver-text">${escapeHtml(pt)}</div>
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
        </div>
      </section>
    `;
  };

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>ASET Daily Market Brief</title>
    <script src="gsap.min.js"></script>
    <style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
        background: #04070c;
        color: #f8fafc;
        font-family: "Outfit", "Inter", sans-serif;
      }
      #root {
        position: relative;
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
        background: radial-gradient(circle at 22% 18%, #0f2922 0%, #060a10 52%, #030508 100%);
      }
      .bg-grid {
        position: absolute;
        inset: 0;
        background-image:
          linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px),
          linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px);
        background-size: 72px 72px;
        pointer-events: none;
        z-index: 1;
      }
      .bg-orb-1 {
        position: absolute;
        width: 720px;
        height: 720px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(16,185,129,0.18) 0%, rgba(16,185,129,0) 70%);
        left: -140px;
        top: 120px;
        pointer-events: none;
        z-index: 1;
      }
      .bg-orb-2 {
        position: absolute;
        width: 680px;
        height: 680px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(56,189,248,0.14) 0%, rgba(56,189,248,0) 70%);
        right: -120px;
        bottom: 180px;
        pointer-events: none;
        z-index: 1;
      }

      /* Top Ticker Tape */
      #ticker-strip {
        position: absolute;
        top: 0;
        left: 0;
        width: ${width}px;
        height: 64px;
        background: rgba(8, 13, 20, 0.92);
        border-bottom: 1px solid rgba(255,255,255,0.1);
        z-index: 50;
        display: flex;
        align-items: center;
        overflow: hidden;
      }
      .ticker-badge {
        background: #10b981;
        color: #03150e;
        font-family: "JetBrains Mono", monospace;
        font-weight: 800;
        font-size: 20px;
        letter-spacing: 1.5px;
        padding: 18px 24px;
        white-space: nowrap;
        z-index: 2;
      }
      .ticker-marquee-wrap {
        flex: 1;
        overflow: hidden;
        white-space: nowrap;
      }
      #ticker-marquee {
        display: inline-block;
        white-space: nowrap;
        font-family: "JetBrains Mono", monospace;
        font-size: 21px;
        color: rgba(248,250,252,0.85);
        padding-left: 24px;
      }

      /* Scene Containers */
      .scene {
        position: absolute;
        inset: 0;
        z-index: 10;
      }
      .scene-inner {
        position: absolute;
        inset: 0;
        padding: ${isVertical ? '120px 112px 410px 112px' : '96px 100px 150px 100px'};
        display: flex;
        flex-direction: column;
      }

      /* Intro Scene */
      .intro-inner-wrap {
        justify-content: center;
      }
      .intro-kicker-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: ${isVertical ? '24px' : '22px'};
      }
      .live-pill {
        display: inline-flex;
        align-items: center;
        gap: 12px;
        padding: 10px 20px;
        border-radius: 999px;
        background: rgba(16,185,129,0.14);
        border: 1px solid rgba(16,185,129,0.4);
        font-family: "JetBrains Mono", monospace;
        font-size: 22px;
        font-weight: 700;
        color: #34d399;
        letter-spacing: 2px;
      }
      .live-dot {
        width: 12px;
        height: 12px;
        border-radius: 50%;
        background: #10b981;
      }
      .date-label {
        font-family: "JetBrains Mono", monospace;
        font-size: 22px;
        color: rgba(255,255,255,0.65);
      }
      .intro-title {
        font-size: ${isVertical ? '84px' : '80px'};
        font-weight: 800;
        line-height: 1.04;
        letter-spacing: -2px;
        margin: 12px 0 28px 0;
        color: #ffffff;
      }
      .intro-title span.accent {
        color: #10b981;
      }
      .pulse-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 14px;
        margin-bottom: ${isVertical ? '44px' : '32px'};
      }
      .pulse-chip {
        padding: 14px 20px;
        border-radius: 14px;
        background: rgba(255,255,255,0.05);
        border: 1px solid rgba(255,255,255,0.12);
        font-family: "JetBrains Mono", monospace;
        font-size: 23px;
        font-weight: 700;
        color: #e2e8f0;
        font-variant-numeric: tabular-nums;
      }
      .intro-section-label {
        font-family: "JetBrains Mono", monospace;
        font-size: 20px;
        font-weight: 700;
        letter-spacing: 2.5px;
        color: rgba(255,255,255,0.5);
        margin-bottom: 18px;
      }
      .intro-teasers {
        display: grid;
        grid-template-columns: ${isVertical ? '1fr' : '1fr 1fr'};
        gap: 20px;
      }
      .teaser-card {
        padding: 28px 30px;
        border-radius: 22px;
        background: rgba(13, 18, 26, 0.94);
        border: 1px solid rgba(255,255,255,0.12);
        box-shadow: 0 24px 60px rgba(0,0,0,0.45);
      }
      .teaser-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 12px;
      }
      .teaser-tag {
        font-family: "JetBrains Mono", monospace;
        font-size: 21px;
        font-weight: 700;
        color: #38bdf8;
      }
      .teaser-pct {
        font-family: "JetBrains Mono", monospace;
        font-size: 32px;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
      }
      .teaser-headline {
        font-size: ${isVertical ? '29px' : '27px'};
        font-weight: 700;
        line-height: 1.28;
        color: #ffffff;
      }

      /* Story Scenes */
      .story-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 20px;
        margin-bottom: 24px;
      }
      .story-rank-tag {
        font-family: "JetBrains Mono", monospace;
        font-size: 22px;
        font-weight: 700;
        letter-spacing: 3px;
        color: rgba(255,255,255,0.55);
        margin-bottom: 8px;
      }
      .story-ticker {
        font-family: "JetBrains Mono", monospace;
        font-size: ${isVertical ? '92px' : '78px'};
        font-weight: 800;
        line-height: 0.95;
        letter-spacing: -2px;
        color: #ffffff;
      }
      .story-company {
        font-size: 28px;
        color: rgba(255,255,255,0.65);
        margin-top: 8px;
      }
      .stat-pill {
        padding: 20px 28px;
        border-radius: 20px;
        border: 1.5px solid;
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
      .stat-pct {
        font-family: "JetBrains Mono", monospace;
        font-size: ${isVertical ? '58px' : '52px'};
        font-weight: 800;
        line-height: 1;
      }
      .stat-price {
        font-family: "JetBrains Mono", monospace;
        font-size: 22px;
        color: rgba(255,255,255,0.8);
        margin-top: 8px;
      }
      .story-headline {
        font-size: ${isVertical ? '38px' : '36px'};
        font-weight: 700;
        line-height: 1.22;
        margin: 0 0 24px 0;
        color: #ffffff;
      }
      .vertical-body {
        display: flex;
        flex-direction: column;
        gap: 22px;
        flex: 1;
      }
      .wide-body {
        display: grid;
        grid-template-columns: 790px 1fr;
        gap: 32px;
        align-items: start;
        flex: 1;
      }
      .chart-card {
        background: rgba(11, 16, 24, 0.94);
        border: 1px solid rgba(255,255,255,0.1);
        border-radius: 22px;
        padding: 20px 22px 14px 22px;
      }
      .chart-card-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 10px;
        font-family: "JetBrains Mono", monospace;
        font-size: 18px;
        color: rgba(255,255,255,0.55);
      }
      .drivers-stack {
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .driver-card {
        display: flex;
        align-items: flex-start;
        gap: 20px;
        padding: 22px 24px;
        border-radius: 18px;
        background: rgba(13, 18, 26, 0.92);
        border: 1px solid rgba(255,255,255,0.1);
      }
      .driver-num {
        font-family: "JetBrains Mono", monospace;
        font-size: 26px;
        font-weight: 800;
        line-height: 1.2;
        flex-shrink: 0;
      }
      .driver-text {
        font-size: ${isVertical ? '28px' : '25px'};
        line-height: 1.32;
        color: rgba(248,250,252,0.92);
      }

      /* Outro Scene */
      .outro-wrap {
        flex: 1;
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        text-align: center;
      }
      .outro-kicker {
        font-family: "JetBrains Mono", monospace;
        font-size: 26px;
        font-weight: 700;
        letter-spacing: 4px;
        color: #10b981;
        margin-bottom: 24px;
      }
      .outro-title {
        font-size: ${isVertical ? '66px' : '64px'};
        font-weight: 800;
        line-height: 1.12;
        margin: 0 0 42px 0;
        max-width: ${isVertical ? '840px' : '1100px'};
      }
      .outro-compare {
        display: grid;
        grid-template-columns: ${isVertical ? '1fr' : '1fr 1fr'};
        gap: 22px;
        width: ${isVertical ? '860px' : '1100px'};
        margin-bottom: 42px;
      }
      .outro-box {
        padding: 28px 32px;
        border-radius: 22px;
        background: rgba(13, 18, 26, 0.92);
        border: 1px solid rgba(255,255,255,0.14);
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .outro-box-ticker {
        font-family: "JetBrains Mono", monospace;
        font-size: 40px;
        font-weight: 800;
      }
      .outro-box-pct {
        font-family: "JetBrains Mono", monospace;
        font-size: 36px;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
      }
      .cta-pill {
        padding: 22px 44px;
        border-radius: 999px;
        background: #10b981;
        color: #03150e;
        font-size: 30px;
        font-weight: 800;
        letter-spacing: 0.5px;
        box-shadow: 0 18px 50px rgba(16,185,129,0.35);
      }

      /* Burned-In Captions inside Safe Zone */
      #captions-wrap {
        position: absolute;
        left: 0;
        right: 0;
        top: ${isVertical ? '1510px' : '905px'};
        height: 140px;
        z-index: 60;
        pointer-events: none;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .cap-item {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0 ${isVertical ? '110px' : '180px'};
      }
      .cap-pill {
        background: rgba(4, 7, 12, 0.88);
        border: 1.5px solid rgba(255,255,255,0.16);
        padding: 14px 28px;
        border-radius: 16px;
        font-size: ${isVertical ? '32px' : '30px'};
        font-weight: 700;
        color: #ffffff;
        text-align: center;
        line-height: 1.25;
        box-shadow: 0 12px 32px rgba(0,0,0,0.55);
      }

      /* Bottom Chapter & Progress Rail */
      #progress-rail {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: ${isVertical ? '110px' : '64px'};
        background: rgba(6, 10, 16, 0.9);
        border-top: 1px solid rgba(255,255,255,0.08);
        z-index: 55;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }
      .chapters-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: ${isVertical ? '18px 96px 0 96px' : '14px 100px 0 100px'};
        font-family: "JetBrains Mono", monospace;
        font-size: 20px;
        color: rgba(255,255,255,0.45);
      }
      .chapter-item.active-init { color: #10b981; font-weight: 700; }
      .progress-track {
        width: 100%;
        height: 8px;
        background: rgba(255,255,255,0.08);
      }
      #progress-fill {
        width: 100%;
        height: 100%;
        background: linear-gradient(90deg, #10b981 0%, #38bdf8 100%);
        transform-origin: left center;
      }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${totalDur}" data-width="${width}" data-height="${height}">
      <div class="bg-grid" data-layout-ignore="true"></div>
      <div id="bg-orb-1" class="bg-orb-1" data-layout-ignore="true"></div>
      <div id="bg-orb-2" class="bg-orb-2" data-layout-ignore="true"></div>

      <!-- Persistent Top Live Ticker Tape -->
      <div id="ticker-strip" class="clip" data-start="0" data-duration="${totalDur}" data-track-index="2">
        <div class="ticker-badge">MARKET LIVE</div>
        <div class="ticker-marquee-wrap">
          <div id="ticker-marquee">${escapeHtml(tickerTapeText)}   //   ${escapeHtml(tickerTapeText)}</div>
        </div>
      </div>

      <!-- Scene 0: Hook & Market Pulse (Frame 0 ready) -->
      <section id="scene-intro" class="clip scene" data-start="${s0}" data-duration="${d0}" data-track-index="1">
        <div id="intro-inner" class="scene-inner intro-inner-wrap">
          <div class="intro-kicker-row">
            <div class="live-pill"><span class="live-dot"></span>DAILY BRIEF</div>
            <div class="date-label">${escapeHtml(storyboard.marketDate)}</div>
          </div>

          <h1 id="intro-title" class="intro-title">
            TOP 2 <span class="accent">STOCK MARKET</span> MOVERS
          </h1>

          <div id="pulse-grid" class="pulse-grid">
            ${pulseItems.map((item, i) => `<div id="pulse-${i}" class="pulse-chip">${escapeHtml(item)}</div>`).join('')}
          </div>

          <div class="intro-section-label">FEATURED IN TODAY'S BRIEF</div>

          <div class="intro-teasers">
            <div id="teaser-1" class="teaser-card">
              <div class="teaser-top">
                <span class="teaser-tag">STORY 01 · ${escapeHtml(storyboard.story1.ticker)}</span>
                <span class="teaser-pct" style="color:${storyboard.story1.isPositive ? '#10b981' : '#ef4444'}">${escapeHtml(storyboard.story1.priceChangePct)}</span>
              </div>
              <div class="teaser-headline">${escapeHtml(storyboard.story1.headline)}</div>
            </div>

            <div id="teaser-2" class="teaser-card">
              <div class="teaser-top">
                <span class="teaser-tag">STORY 02 · ${escapeHtml(storyboard.story2.ticker)}</span>
                <span class="teaser-pct" style="color:${storyboard.story2.isPositive ? '#10b981' : '#ef4444'}">${escapeHtml(storyboard.story2.priceChangePct)}</span>
              </div>
              <div class="teaser-headline">${escapeHtml(storyboard.story2.headline)}</div>
            </div>
          </div>
        </div>
      </section>

      <!-- Scene 1: Story 1 -->
      ${renderStoryMarkup(storyboard.story1, 's1', c1, s1, d1)}

      <!-- Scene 2: Story 2 -->
      ${renderStoryMarkup(storyboard.story2, 's2', c2, s2, d2)}

      <!-- Scene 3: Outro -->
      <section id="scene-outro" class="clip scene" data-start="${s3}" data-duration="${d3}" data-track-index="1">
        <div id="outro-inner" class="scene-inner outro-wrap">
          <div class="outro-kicker">CLOSING BELL RECAP</div>
          <h2 id="outro-title" class="outro-title">${escapeHtml(storyboard.outro.headline)}</h2>
          <div class="outro-compare">
            <div id="outro-card-1" class="outro-box">
              <span class="outro-box-ticker">${escapeHtml(storyboard.story1.ticker)}</span>
              <span class="outro-box-pct" style="color:${storyboard.story1.isPositive ? '#10b981' : '#ef4444'}">${escapeHtml(storyboard.story1.priceChangePct)}</span>
            </div>
            <div id="outro-card-2" class="outro-box">
              <span class="outro-box-ticker">${escapeHtml(storyboard.story2.ticker)}</span>
              <span class="outro-box-pct" style="color:${storyboard.story2.isPositive ? '#10b981' : '#ef4444'}">${escapeHtml(storyboard.story2.priceChangePct)}</span>
            </div>
          </div>
          <div id="cta-pill" class="cta-pill">SUBSCRIBE FOR DAILY MARKET ALERTS</div>
        </div>
      </section>

      <!-- Synchronized Burned-In Captions -->
      <div id="captions-wrap" class="clip" data-start="0" data-duration="${totalDur}" data-track-index="4" data-layout-allow-caption-zone="true">
        ${captions
          .map(
            (c) => `
            <div id="${c.id}" class="clip cap-item" data-start="${c.start}" data-duration="${c.duration}" data-track-index="4">
              <span id="${c.id}-pill" class="cap-pill">${escapeHtml(c.text)}</span>
            </div>
          `
          )
          .join('')}
      </div>

      <!-- Bottom Chapter & Progress Rail -->
      <div id="progress-rail" class="clip" data-start="0" data-duration="${totalDur}" data-track-index="3">
        <div class="chapters-row">
          <span id="ch-0" class="chapter-item">00 PULSE</span>
          <span id="ch-1" class="chapter-item">01 ${escapeHtml(storyboard.story1.ticker)}</span>
          <span id="ch-2" class="chapter-item">02 ${escapeHtml(storyboard.story2.ticker)}</span>
          <span id="ch-3" class="chapter-item">03 RECAP</span>
        </div>
        <div class="progress-track">
          <div id="progress-fill"></div>
        </div>
      </div>

      <!-- Synchronized Voiceover + Subtle Broadcast Underscore -->
      <audio id="voice-0" src="voice_0.wav" data-start="${s0}" data-duration="${rawDurs[0].toFixed(2)}" data-volume="1.0"></audio>
      <audio id="voice-1" src="voice_1.wav" data-start="${s1}" data-duration="${rawDurs[1].toFixed(2)}" data-volume="1.0"></audio>
      <audio id="voice-2" src="voice_2.wav" data-start="${s2}" data-duration="${rawDurs[2].toFixed(2)}" data-volume="1.0"></audio>
      <audio id="voice-3" src="voice_3.wav" data-start="${s3}" data-duration="${rawDurs[3].toFixed(2)}" data-volume="1.0"></audio>
      ${
        hasBgm
          ? `<audio id="bgm" src="bgm.wav" data-start="0" data-duration="${totalDur}" data-volume="0.08" data-fade-in="0.5" data-fade-out="1.0"></audio>`
          : ''
      }

      <script>
        (function () {
          const tl = gsap.timeline({ paused: true });

          // Continuous ambient motion + ticker + progress bar
          tl.fromTo("#bg-orb-1", { x: -20, y: -15, scale: 0.95 }, { x: 80, y: 50, scale: 1.12, duration: ${totalDur}, ease: "sine.inOut" }, 0);
          tl.fromTo("#bg-orb-2", { x: 20, y: 20, scale: 1.05 }, { x: -70, y: -45, scale: 0.92, duration: ${totalDur}, ease: "sine.inOut" }, 0);
          tl.fromTo("#ticker-marquee", { x: 0 }, { x: -900, duration: ${totalDur}, ease: "none" }, 0);
          tl.fromTo("#progress-fill", { scaleX: 0 }, { scaleX: 1, duration: ${totalDur}, ease: "none" }, 0);

          // Chapter highlight states
          tl.fromTo("#ch-0", { color: "#10b981" }, { color: "#10b981", duration: 0.1 }, 0);
          tl.to("#ch-0", { color: "rgba(255,255,255,0.45)", duration: 0.2 }, ${s1});
          tl.fromTo("#ch-1", { color: "rgba(255,255,255,0.45)" }, { color: "#10b981", duration: 0.2 }, ${s1});
          tl.to("#ch-1", { color: "rgba(255,255,255,0.45)", duration: 0.2 }, ${s2});
          tl.fromTo("#ch-2", { color: "rgba(255,255,255,0.45)" }, { color: "#10b981", duration: 0.2 }, ${s2});
          tl.to("#ch-2", { color: "rgba(255,255,255,0.45)", duration: 0.2 }, ${s3});
          tl.fromTo("#ch-3", { color: "rgba(255,255,255,0.45)" }, { color: "#10b981", duration: 0.2 }, ${s3});

          // Scene 0: Immediate Frame-0 Hook + Staggered Pulses & Teasers
          tl.fromTo("#intro-title", { y: 18, opacity: 0.92 }, { y: 0, opacity: 1, duration: 0.55, ease: "power3.out" }, 0);
          ${pulseItems
            .map(
              (_, i) =>
                `tl.fromTo("#pulse-${i}", { y: 24, opacity: 0, scale: 0.92 }, { y: 0, opacity: 1, scale: 1, duration: 0.45, ease: "back.out(1.6)" }, ${(0.25 + i * 0.18).toFixed(2)});`
            )
            .join('\n')}
          tl.fromTo("#teaser-1", { x: -45, opacity: 0 }, { x: 0, opacity: 1, duration: 0.6, ease: "power3.out" }, ${(Math.min(1.1, d0 * 0.22)).toFixed(2)});
          tl.fromTo("#teaser-2", { x: 45, opacity: 0 }, { x: 0, opacity: 1, duration: 0.6, ease: "power3.out" }, ${(Math.min(1.5, d0 * 0.34)).toFixed(2)});
          tl.to("#intro-inner", { opacity: 0, y: -24, duration: 0.32, ease: "power2.in" }, ${(Math.max(0.5, d0 - 0.35)).toFixed(2)});

          // Helper for Story 1 & Story 2 kinetic timelines
          function addStoryAnimations(prefix, startAt, dur, pctTarget, priceTarget, metricLabel, lineLen, isPos) {
            const sign = pctTarget >= 0 ? "+" : "";
            const pctObj = { val: 0 };
            const pctEl = document.getElementById(prefix + "-pct");
            const priceEl = document.getElementById(prefix + "-price");

            tl.fromTo("#" + prefix + "-inner", { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.4, ease: "power3.out" }, startAt);
            tl.fromTo("#" + prefix + "-ticker", { x: -36, opacity: 0 }, { x: 0, opacity: 1, duration: 0.5, ease: "power4.out" }, startAt + 0.08);
            tl.fromTo("#" + prefix + "-stat-pill", { scale: 0.84, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(1.7)" }, startAt + 0.15);

            // Live tabular count-up
            tl.fromTo(
              pctObj,
              { val: 0 },
              {
                val: pctTarget,
                duration: 1.35,
                ease: "power2.out",
                onUpdate: function () {
                  if (pctEl) {
                    const v = pctObj.val;
                    const s = v >= 0 ? "+" : "";
                    pctEl.textContent = s + v.toFixed(2) + "%";
                  }
                  if (priceEl && priceTarget !== null) {
                    const ratio = pctTarget !== 0 ? Math.min(1, Math.abs(pctObj.val / pctTarget)) : 1;
                    const shown = priceTarget * (0.94 + 0.06 * ratio);
                    priceEl.textContent = metricLabel + ": $" + shown.toFixed(2);
                  }
                },
              },
              startAt + 0.2
            );

            tl.fromTo("#" + prefix + "-headline", { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55, ease: "power3.out" }, startAt + 0.35);
            tl.fromTo("#" + prefix + "-chart-card", { y: 28, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: "power3.out" }, startAt + 0.45);

            // Self-drawing SVG path + area + endpoint pulse
            tl.fromTo("#" + prefix + "-line", { strokeDashoffset: lineLen }, { strokeDashoffset: 0, duration: 1.65, ease: "power2.inOut" }, startAt + 0.65);
            tl.fromTo("#" + prefix + "-area", { opacity: 0 }, { opacity: 1, duration: 0.9, ease: "power2.out" }, startAt + 1.1);
            tl.fromTo("#" + prefix + "-dot", { scale: 0, transformOrigin: "center center" }, { scale: 1, duration: 0.35, ease: "back.out(2.2)" }, startAt + 2.1);
            tl.fromTo("#" + prefix + "-dot-ring", { scale: 0.3, opacity: 0, transformOrigin: "center center" }, { scale: 1.35, opacity: 0.85, duration: 0.7, ease: "power2.out" }, startAt + 2.15);

            // Staggered driver cards synchronized over the story segment
            const cardTimes = [
              startAt + Math.min(1.2, dur * 0.14),
              startAt + Math.min(3.4, dur * 0.36),
              startAt + Math.min(5.6, dur * 0.58),
            ];
            for (let ci = 0; ci < 3; ci++) {
              tl.fromTo(
                "#" + prefix + "-card-" + ci,
                { x: 36, opacity: 0 },
                { x: 0, opacity: 1, duration: 0.55, ease: "power3.out" },
                cardTimes[ci]
              );
            }

            tl.to("#" + prefix + "-inner", { opacity: 0, y: -24, duration: 0.32, ease: "power2.in" }, Math.max(startAt + 0.6, startAt + dur - 0.35));
          }

          addStoryAnimations("s1", ${s1}, ${d1}, ${s1PctNum}, ${s1PriceNum !== null ? s1PriceNum : 'null'}, ${JSON.stringify(storyboard.story1.metricLabel)}, ${c1.pathLen}, ${storyboard.story1.isPositive});
          addStoryAnimations("s2", ${s2}, ${d2}, ${s2PctNum}, ${s2PriceNum !== null ? s2PriceNum : 'null'}, ${JSON.stringify(storyboard.story2.metricLabel)}, ${c2.pathLen}, ${storyboard.story2.isPositive});

          // Scene 3: Outro
          tl.fromTo("#outro-inner", { opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1, duration: 0.45, ease: "power3.out" }, ${s3});
          tl.fromTo("#outro-title", { y: 26, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55, ease: "power3.out" }, ${(s3 + 0.12).toFixed(2)});
          tl.fromTo("#outro-card-1", { x: -34, opacity: 0 }, { x: 0, opacity: 1, duration: 0.5, ease: "back.out(1.6)" }, ${(s3 + 0.4).toFixed(2)});
          tl.fromTo("#outro-card-2", { x: 34, opacity: 0 }, { x: 0, opacity: 1, duration: 0.5, ease: "back.out(1.6)" }, ${(s3 + 0.55).toFixed(2)});
          tl.fromTo("#cta-pill", { y: 24, scale: 0.88, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.55, ease: "back.out(1.8)" }, ${(s3 + 0.85).toFixed(2)});

          // Caption cue pop-ins
          ${captions
            .map(
              (c) =>
                `tl.fromTo("#${c.id}-pill", { y: 12, opacity: 0, scale: 0.95 }, { y: 0, opacity: 1, scale: 1, duration: 0.16, ease: "power2.out" }, ${c.start});`
            )
            .join('\n')}

          window.__timelines = window.__timelines || {};
          window.__timelines["main"] = tl;
        })();
      </script>
    </div>
  </body>
</html>`;
}

// Emergency fallback if headless Chrome / HyperFrames is unavailable on a host
async function renderFallbackWithSharpFfmpeg(params: {
  workDir: string;
  videoPath: string;
  storyboard: DailyStoryboard;
  wavPaths: [string, string, string, string];
  durations: [number, number, number, number];
  width: number;
  height: number;
}): Promise<void> {
  const { workDir, videoPath, storyboard, wavPaths, durations, width, height } = params;
  const isVertical = height > width;
  const makeSlideSvg = (title: string, sub: string, accent = '#10b981') => `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" fill="#05070a" />
      <text x="${width / 2}" y="${height * 0.4}" text-anchor="middle" fill="${accent}" font-family="JetBrains Mono, monospace" font-size="36" font-weight="700">${escapeXml(title)}</text>
      ${wrapLines(sub, isVertical ? 26 : 42, 3)
        .map(
          (l, i) =>
            `<text x="${width / 2}" y="${height * 0.5 + i * 68}" text-anchor="middle" fill="#ffffff" font-family="Noto Sans, sans-serif" font-size="52" font-weight="700">${escapeXml(l)}</text>`
        )
        .join('')}
    </svg>`;

  const svgs = [
    makeSlideSvg(storyboard.marketDate, storyboard.intro.headline),
    makeSlideSvg(`${storyboard.story1.ticker} ${storyboard.story1.priceChangePct}`, storyboard.story1.headline),
    makeSlideSvg(`${storyboard.story2.ticker} ${storyboard.story2.priceChangePct}`, storyboard.story2.headline),
    makeSlideSvg('DAILY RECAP', storyboard.outro.headline),
  ];

  const segmentPaths: string[] = [];
  for (let i = 0; i < 4; i++) {
    const pngPath = path.join(workDir, `fb_${i}.png`);
    const segPath = path.join(workDir, `fb_${i}.mp4`);
    await sharp(Buffer.from(svgs[i])).png().toFile(pngPath);
    await execFileAsync('ffmpeg', [
      '-y',
      '-loop',
      '1',
      '-i',
      pngPath,
      '-i',
      wavPaths[i],
      '-t',
      String(durations[i]),
      '-vf',
      `fps=24,fade=t=in:st=0:d=0.3`,
      '-af',
      'apad=pad_dur=0.45,aresample=44100',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-ac',
      '2',
      '-b:a',
      '192k',
      '-shortest',
      segPath,
    ]);
    segmentPaths.push(segPath);
  }

  const concatListPath = path.join(workDir, 'concat.txt');
  fs.writeFileSync(
    concatListPath,
    segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n')
  );
  await execFileAsync('ffmpeg', [
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    concatListPath,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ac',
    '2',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    videoPath,
  ]);
}

export async function renderBroadcastVideo(params: {
  runId: string;
  storyboard: DailyStoryboard;
  audioWavBuffers: [Buffer, Buffer, Buffer, Buffer];
  videoFormat: '9:16' | '16:9';
}): Promise<{ videoFilename: string; videoPath: string; durationSec: number; renderer: 'hyperframes' | 'ffmpeg-fallback' }> {
  const { runId, storyboard, audioWavBuffers, videoFormat } = params;
  const width = videoFormat === '9:16' ? 1080 : 1920;
  const height = videoFormat === '9:16' ? 1920 : 1080;

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `aset-hf-${runId}-`));
  try {
    const wavPaths: [string, string, string, string] = [
      path.join(workDir, 'voice_0.wav'),
      path.join(workDir, 'voice_1.wav'),
      path.join(workDir, 'voice_2.wav'),
      path.join(workDir, 'voice_3.wav'),
    ];
    for (let i = 0; i < 4; i++) {
      fs.writeFileSync(wavPaths[i], audioWavBuffers[i]);
    }

    const rawDurs: [number, number, number, number] = [
      await getWavDurationSeconds(wavPaths[0]),
      await getWavDurationSeconds(wavPaths[1]),
      await getWavDurationSeconds(wavPaths[2]),
      await getWavDurationSeconds(wavPaths[3]),
    ];

    const durations: [number, number, number, number] = [
      Number((rawDurs[0] + 0.45).toFixed(2)),
      Number((rawDurs[1] + 0.45).toFixed(2)),
      Number((rawDurs[2] + 0.45).toFixed(2)),
      Number((rawDurs[3] + 0.55).toFixed(2)),
    ];
    const totalDuration = durations[0] + durations[1] + durations[2] + durations[3];

    // Copy local GSAP bundle so HyperFrames renders 100% deterministically offline
    const localGsapSrc = path.resolve(process.cwd(), 'node_modules/gsap/dist/gsap.min.js');
    if (fs.existsSync(localGsapSrc)) {
      fs.copyFileSync(localGsapSrc, path.join(workDir, 'gsap.min.js'));
    }

    // Generate subtle studio ambient underscore
    let hasBgm = false;
    try {
      await generateAmbientUnderscoreWav(path.join(workDir, 'bgm.wav'), totalDuration);
      hasBgm = true;
    } catch {
      hasBgm = false;
    }

    const html = buildHyperframesHtml({
      storyboard,
      width,
      height,
      durations,
      rawDurs,
      hasBgm,
    });
    fs.writeFileSync(path.join(workDir, 'index.html'), html, 'utf8');

    const videoFilename = `aset_daily_${runId}.mp4`;
    const videoPath = path.join(VIDEOS_DIR, videoFilename);
    const hyperframesCli = path.resolve(process.cwd(), 'node_modules/hyperframes/bin/hyperframes.mjs');
    const chromePath = findHeadlessChromeBinary();

    if (fs.existsSync(hyperframesCli)) {
      try {
        await execFileAsync(
          process.execPath,
          [
            hyperframesCli,
            'render',
            workDir,
            '-o',
            videoPath,
            '--fps',
            '18',
            '--quality',
            'draft',
            '--low-memory-mode',
            '--quiet',
          ],
          {
            env: {
              ...process.env,
              ...(chromePath ? { HYPERFRAMES_BROWSER_PATH: chromePath } : {}),
            },
            maxBuffer: 10 * 1024 * 1024,
            timeout: 360000,
          }
        );

        return {
          videoFilename,
          videoPath,
          durationSec: Number(totalDuration.toFixed(1)),
          renderer: 'hyperframes',
        };
      } catch (hfErr) {
        console.warn('[ASET HyperFrames] Render failed, falling back to Sharp/FFmpeg:', hfErr);
      }
    }

    await renderFallbackWithSharpFfmpeg({
      workDir,
      videoPath,
      storyboard,
      wavPaths,
      durations,
      width,
      height,
    });

    return {
      videoFilename,
      videoPath,
      durationSec: Number(totalDuration.toFixed(1)),
      renderer: 'ffmpeg-fallback',
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
