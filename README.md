# ARTSTUDIO

**A simple, personalized content engine for every business.**

ARTSTUDIO helps any business describe its brand once, connect an AI model, create on-brand content and manage a social publishing workflow.

Contact: **[@amormagics](https://www.instagram.com/amormagics/)**

## Start in GitHub Codespaces

1. Sign in to GitHub.
2. Open **[ARTSTUDIO in Codespaces](https://codespaces.new/artclass11/ARTSTUDIO?quickstart=1)**.
3. Create a Codespace from the `main` branch.
4. Wait for first-time setup. Dependencies install and the app starts on port `3000`.
5. Open the forwarded **ARTSTUDIO** port in the browser.

No local terminal, `.env` file or encryption-key editing is needed for a private Codespaces demo.

## First demo: Sant Tukaram Gatha

1. Open the **Demo pack** section.
2. Preview the Marathi sample post, carousel and two short-video scripts.
3. Click **डेमो ड्राफ्ट्स जोडा**.
4. Open **Publishing** to review the four drafts.

The sample is based on the Internet Archive item **[संत तुकाराम गाथा](https://archive.org/details/sant-tukaram-gatha)**. Its metadata identifies Marathi as the language and displays Public Domain Mark 1.0. The demo uses short abhang excerpts and original explanatory copy. Check the specific scan/edition and all third-party material before commercial reuse.

The demo includes two Marathi Reel / Short drafts that can be rendered as vertical MP4 videos in **Video Studio**. Open Video Studio, optionally add a recorded Marathi voiceover (MP3, WAV, M4A, OGG or WebM), and select **Render MP4**. Without a recording, ARTSTUDIO exports an animated, silent MP4; it does not invent or synthesize a spoken voice. Up to 8 optional JPG, PNG or WebP photos can be used as scene backgrounds.

## Connect an AI model

Open **AI & tools** and add your own provider and API key:
- OpenAI-compatible APIs (OpenAI, DeepSeek, OpenRouter, Groq, Together, vLLM).
- Anthropic.
- Google Gemini.
- Local Ollama.

The app encrypts provider keys on the server. For a private first run, it generates a local key in `data/.encryption-key`. Keep that file and the database together. If you delete the key, previously stored API keys cannot be decrypted.

For production hosting, set a stable `APP_ENCRYPTION_KEY` in the host's secret manager.

## Create your own business content

1. Open **Your brand**.
2. Enter business name, type, description, audience, location, tone, language and call to action.
3. Save the profile.
4. Connect a model under **AI & tools**.
5. Open **Create content**, select a platform and format, and describe the content in everyday language.
6. Review the generated draft before scheduling or publishing.

## Publishing status

The starter includes a local MP4 renderer for Reel / Short drafts (FFmpeg + Sharp), a content queue, a local schedule worker and a generic publishing webhook. It does **not** yet contain production-ready direct OAuth/publishing adapters for Instagram, Facebook, TikTok or YouTube.

For publishing, configure an HTTPS publishing bridge and platform-authorized adapters. The bridge must return `status: "sent"` plus a platform post ID or URL before ARTSTUDIO marks content as sent. A generic HTTP success response is not proof of publication.

Scheduled items are checked once per minute while the server process is running. Keep the server running for the local schedule worker to operate.

## Local Windows setup

Requirements: Node.js 22+, Git and FFmpeg. For correct Marathi text, install a Devanagari font such as Noto Sans Devanagari (Windows also commonly includes Nirmala UI).

```powershell
git clone https://github.com/artclass11/ARTSTUDIO.git
cd ARTSTUDIO
npm install
npm run dev
```

Open http://localhost:3000. The app generates a local encryption key automatically on first start. Install FFmpeg and ensure `ffmpeg` is available on PATH (or set `FFMPEG_PATH`).

## Important

This is a single-workspace starter for demos and private testing, not a production multi-tenant SaaS. Before onboarding paying customers, add account authentication and tenant isolation, platform OAuth and publishing adapters, media generation/storage, persistent background jobs, billing, usage limits, backups, audit logging and security tests.

Never commit `.env`, `data/`, API keys, OAuth tokens or the local encryption key.

## License

MIT
