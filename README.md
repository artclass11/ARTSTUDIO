# ASET Intelligence — Daily Stock Market Video Studio & Research Terminal

ASET is an automated financial intelligence platform and **Daily Top 2 Stock Market Stories Video & YouTube Auto-Publisher**. It pairs a live equity research terminal with a **$0/month autonomous video pipeline** powered by open-source tools.

## Key Capabilities

### 1. Autonomous Daily Video Studio ($0 Open-Source Stack)
- **Live Market Quotes & News (`Free Engine`)**: Automatically ranks the top 2 daily US equity movers using public Yahoo Finance chart data and Google News RSS headlines (zero API key required), with optional Gemini Search Grounding mode.
- **Natural Human Neural Voiceover (`msedge-tts`)**: Synthesizes broadcast-paced human neural narration (`Andrew`, `Ava`, `Brian`, `Emma`, `Ryan`) processed through FFmpeg studio compression and loudness normalization.
- **Motion-Graphics Video Rendering (`HyperFrames` + `GSAP` + `FFmpeg`)**: Renders deterministic 1080p `9:16` Shorts or `16:9` widescreen MP4 videos with animated count-up metrics, self-drawing SVG price charts, live breaking ticker tape, staggered driver cards, synchronized burned-in captions, and subtle ambient underscore.
- **Hands-Free YouTube Publishing**: One-time OAuth 2.0 setup stores an offline refresh token for unattended daily uploads via YouTube Data API v3 (`10,000` free quota units/day).
- **24/7 Cloud Automation**: Includes `.github/workflows/daily-stock-youtube.yml` and `scripts/run-daily-cli.ts` for free weekday execution on GitHub Actions, plus an in-app `node-cron` scheduler.

### 2. Equity Research Terminal
- Real-time stock analysis reports with source citations, key financial metrics, and one-click PDF export.

## Getting Started

### Prerequisites
- Node.js 22+
- FFmpeg (`sudo apt-get install ffmpeg`)

### Local Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Ensure HyperFrames headless Chromium is ready (for animated motion-graphics rendering):
   ```bash
   npx hyperframes browser ensure
   ```
3. Configure environment variables (optional unless using YouTube auto-upload or Gemini mode):
   ```bash
   cp .env.example .env
   ```
4. Start the development server on port `3000`:
   ```bash
   npm run dev
   ```

### Headless CLI / GitHub Actions Run
```bash
npx tsx scripts/run-daily-cli.ts
```

For automated weekday YouTube uploads in GitHub Actions, add `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and `YOUTUBE_REFRESH_TOKEN` (and optionally `GEMINI_API_KEY`) under **Repository Settings > Secrets and variables > Actions**.

## License
MIT
