import express from 'express';
import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';
import {
  getAutomationSettings,
  getPipelineRun,
  listPipelineRuns,
  updateAutomationSettings,
  updatePipelineRun,
  VIDEOS_DIR,
} from './server/db.js';
import {
  getActiveRunId,
  initScheduler,
  rescheduleAutomationJob,
  triggerDailyPipeline,
} from './server/pipeline.js';
import {
  createYouTubeAuthUrl,
  disconnectYouTube,
  getPublicYouTubeStatus,
  handleYouTubeOAuthCallback,
  uploadVideoToYouTube,
} from './server/youtube.js';

dotenv.config();

// Initialize Gemini SDK with User-Agent heading telemetry
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  // API Endpoint for secure analytical generation
  app.post('/api/analyze', async (req, res) => {
    try {
      const { query, mode = 'thinking' } = req.body;
      if (!query || typeof query !== 'string') {
        return res.status(400).json({ error: 'Query is required and must be a string.' });
      }

      if (!process.env.GEMINI_API_KEY) {
        console.error('Missing GEMINI_API_KEY on the server environment.');
        return res.status(500).json({ error: 'Server key configuration error. Please register GEMINI_API_KEY in Settings > Secrets.' });
      }

      console.log(`Analyzing: "${query}" using mode: ${mode}`);

      let modelName = 'gemini-3.1-pro-preview';
      let config: any = {
        systemInstruction: `You are an elite, highly analytical intelligence system (ASET v1.2). Create an extremely in-depth, expansive, and professional-grade analysis report based on the user's request.
          
CRITICAL INSTRUCTIONS:
1. You MUST use factual, precise, and authentic data. You can handle ANY topic (Finance, Technology, Global Markets, Science, etc.).
2. Prioritize data from authoritative sources relevant to the query (e.g., SEC filings for finance, institutional research, top-tier news, scientific journals).
3. Strictly EXCLUDE rumors and unverified sources. DO NOT hallucinate facts or figures. Explicitly state "N/A" if data is unavailable.
4. Format the output as a highly structured, comprehensive Markdown report with professional terminology and analytical rigor. The report must be extremely detailed and go deeply into the specifics of the query.
5. Provide specific metrics or KPIs relevant to the topic. If financial, include KPIs like ROE, P/E ratio, Market Cap, YoY growth, and cash flow yield metrics.
6. Include relevant institutional analytical sections (e.g., "Macroeconomic Context", "Fundamental Drivers", "Key Catalysts", "Risk Factors" or equivalent for non-financial topics).
7. Maintain an objective, highly analytical, and institutional tone.
8. SPECIAL DIRECTIVE FOR STOCK & FINANCIAL IN-DEPTH ANALYSIS:
   - If the query is about analyzing a corporate stock, public company, or financial asset, you MUST evaluate it using global financial and accounting standards (IFRS & US GAAP).
   - Perform a FORENSIC accounting audit. Do not accept reported Net Income or Book Value at face value.
   - Direct aggressive focus to the CASH FLOW STATEMENT: operating cash flows, Capex, changes in working capital, free cash flow (FCF), and debt service coverage.
   - Analyze the Quality of Earnings by comparing Operating Cash Flow to Net Income over time. Identify any aggressive accruals, capitalizations, or misleading non-cash accounting adjustments in the Balance Sheet.
   - Create a dedicated section named "Forensic Cash Flow & Accruals Analysis" with a detailed reported metrics table containing REAL numbers (rather than simulated assumptions) from recent years.
9. You MUST output your response in two parts:
   First, the comprehensive Markdown report. 
   - If the user asks for a specific number of items, attempt to list ALL of them.
   - For lists of more than 5 items, you MUST format the data as a beautifully styled Markdown table.
   - If you cannot accurately find all requested items, state the search limitations explicitly.
   
   Second, at the very end of your response, append a JSON block containing the ACTUAL data for a highly aesthetic, Instagram-ready infographic chart.
   
If the user queries a single entity/topic, provide a line chart showing a trend.
If the user queries a list or comparison, provide a comparison chart (Bar chart).

Use this exact JSON structure, replacing the sample data with REAL data:
\`\`\`json
{
  "chartTitle": "CATCHY BOLD INSTAGRAM-READY TITLE",
  "chartType": "line",
  "xAxisKey": "year",
  "chartUnit": "Value/Unit",
  "series": [
    { "key": "metric1", "name": "Metric 1", "color": "#ffffff" },
    { "key": "metric2", "name": "Metric 2", "color": "#888888" }
  ],
  "data": [
    { "year": "2019", "metric1": 100.5, "metric2": 20.1 },
    { "year": "2020", "metric1": 110.2, "metric2": 25.4 }
  ],
  "highlights": [
    { "label": "Key Metric 1", "value": "123" },
    { "label": "Key Metric 2", "value": "456" },
    { "label": "Key Metric 3", "value": "789" },
    { "label": "Key Metric 4", "value": "012" }
  ],
  "keyInsight": "Punchy, Instagram-caption style insight that summarizes the 'So What?' factor."
}
\`\`\`
If chart data is unavailable, provide an empty array for data.`,
      };

      // Set up sequential attempt configurations using active Gemini models
      const attempts: { model: string; config: any; description: string }[] = [];

      if (mode === 'thinking') {
        attempts.push({
          model: 'gemini-4-hydrogen',
          config: {
            systemInstruction: config.systemInstruction,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.HIGH
            }
          },
          description: 'Gemini 4 Hydrogen (Thinking)'
        });

        attempts.push({
          model: 'gemini-3.1-flash-lite',
          config: {
            systemInstruction: config.systemInstruction,
          },
          description: 'Gemini 3.1 Flash Lite'
        });
      } else {
        attempts.push({
          model: 'gemini-4-hydrogen',
          config: {
            systemInstruction: config.systemInstruction,
            tools: [{ googleSearch: {} }],
          },
          description: 'Gemini 4 Hydrogen (Search)'
        });

        attempts.push({
          model: 'gemini-3.1-flash-lite',
          config: {
            systemInstruction: config.systemInstruction,
            tools: [{ googleSearch: {} }],
          },
          description: 'Gemini 3.1 Flash Lite (Search)'
        });

        attempts.push({
          model: 'gemini-4-hydrogen',
          config: {
            systemInstruction: config.systemInstruction,
          },
          description: 'Gemini 4 Hydrogen (Standard fallback)'
        });
      }

      let lastError: any = null;
      let finalResponseText: string | undefined = undefined;
      let selectedModelName: string = '';

      for (const attempt of attempts) {
        try {
          console.log(`[ASET API] Attempting generation with client module: ${attempt.description}...`);
          const response = await ai.models.generateContent({
            model: attempt.model,
            contents: query,
            config: attempt.config
          });
          
          if (response && response.text) {
            finalResponseText = response.text;
            selectedModelName = attempt.description;
            console.log(`[ASET API] Success! Response fetched using ${attempt.description}`);
            break;
          }
        } catch (err: any) {
          console.warn(`[ASET API] Attempt failed with ${attempt.description}:`, err.message || err);
          lastError = err;
          // If the error states that API key is invalid/unauthorized (as opposed to quota), we might want to propagate it
          if (err.status === 'UNAUTHENTICATED' || (err.message && err.message.includes('API key not valid'))) {
            throw err;
          }
        }
      }

      if (!finalResponseText) {
        throw lastError || new Error('All high-power model generation fallback structures were exhausted.');
      }

      res.json({ text: finalResponseText, modelUsed: selectedModelName });
    } catch (error: any) {
      console.error('Error invoking Gemini model:', error);
      
      const errorStr = (error.message || '').toLowerCase();
      const statusStr = String(error.status || error.code || '');
      
      let isKeyIssue = false;
      let issueType = 'unknown';
      let friendlyDetails = '';

      if (errorStr.includes('leaked') || errorStr.includes('compromised')) {
        isKeyIssue = true;
        issueType = 'leaked';
        friendlyDetails = "The Gemini API Key has been flagged as leaked by Google. This occurs when an API key is committed or exposed publicly on platforms like GitHub. You need to replace this key with a fresh one.";
      } else if (errorStr.includes('quota') || errorStr.includes('rate-limit') || statusStr === '429' || errorStr.includes('resource_exhausted') || errorStr.includes('exhausted')) {
        isKeyIssue = true;
        issueType = 'quota';
        friendlyDetails = "The current Gemini API Key's free tier quota limit has been exceeded (Rate Limit / Resource Exhausted). Please retry in a few seconds, or register a dedicated personal/corporate API key in Secrets.";
      } else if (errorStr.includes('api key') || errorStr.includes('invalid') || statusStr === '403' || statusStr === 'UNAUTHENTICATED' || errorStr.includes('key not valid')) {
        isKeyIssue = true;
        issueType = 'invalid';
        friendlyDetails = "The configured Gemini API Key is invalid or unauthorized. Please verify you copied and pasted the entire key correctly, and that billing is operational if using enterprise features.";
      }

      if (isKeyIssue) {
        return res.status(500).json({
          error: error.message || 'Database analytics generation failed due to an API Key issue.',
          isKeyIssue,
          issueType,
          details: friendlyDetails
        });
      }

      res.status(500).json({ error: error.message || 'Failed to complete analysis request.' });
    }
  });

  // =========================================================================
  // Daily Stock Video & YouTube Automation Routes
  // =========================================================================

  app.get('/api/automation/status', (_req, res) => {
    try {
      res.json({
        settings: getAutomationSettings(),
        youtube: getPublicYouTubeStatus(),
        activeRunId: getActiveRunId(),
        runs: listPipelineRuns(20),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to read automation status.' });
    }
  });

  app.put('/api/automation/settings', (req, res) => {
    try {
      const body = req.body || {};
      const allowedFormats = ['9:16', '16:9'];
      const allowedVoices = ['Charon', 'Kore', 'Puck', 'Fenrir', 'Zephyr'];
      const allowedPrivacy = ['public', 'unlisted', 'private'];
      const allowedEngines = ['free', 'gemini'];

      if (body.cronExpression !== undefined) {
        if (typeof body.cronExpression !== 'string' || !cron.validate(body.cronExpression)) {
          return res.status(400).json({ error: 'Invalid cron expression.' });
        }
      }
      if (body.videoFormat !== undefined && !allowedFormats.includes(body.videoFormat)) {
        return res.status(400).json({ error: 'Invalid video format.' });
      }
      if (body.voiceName !== undefined && !allowedVoices.includes(body.voiceName)) {
        return res.status(400).json({ error: 'Invalid voice selection.' });
      }
      if (body.privacyStatus !== undefined && !allowedPrivacy.includes(body.privacyStatus)) {
        return res.status(400).json({ error: 'Invalid privacy status.' });
      }
      if (body.engineMode !== undefined && !allowedEngines.includes(body.engineMode)) {
        return res.status(400).json({ error: 'Invalid engine mode.' });
      }

      const updated = updateAutomationSettings({
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        cronExpression: typeof body.cronExpression === 'string' ? body.cronExpression.trim() : undefined,
        timezone: typeof body.timezone === 'string' ? body.timezone.trim().slice(0, 64) : undefined,
        videoFormat: body.videoFormat,
        voiceName: body.voiceName,
        privacyStatus: body.privacyStatus,
        autoPublishYouTube: typeof body.autoPublishYouTube === 'boolean' ? body.autoPublishYouTube : undefined,
        customFocus: typeof body.customFocus === 'string' ? body.customFocus.trim().slice(0, 140) : undefined,
        engineMode: body.engineMode,
      });

      rescheduleAutomationJob();
      res.json({ settings: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to save automation settings.' });
    }
  });

  app.post('/api/automation/run', async (_req, res) => {
    try {
      const run = await triggerDailyPipeline('manual');
      res.status(202).json({ run });
    } catch (err: any) {
      res.status(409).json({ error: err.message || 'Failed to start pipeline run.' });
    }
  });

  app.get('/api/automation/runs/:id', (req, res) => {
    const run = getPipelineRun(req.params.id);
    if (!run) {
      return res.status(404).json({ error: 'Run not found.' });
    }
    res.json({ run });
  });

  app.get('/api/automation/videos/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^aset_daily_[a-f0-9-]+\.mp4$/i.test(filename)) {
      return res.status(400).json({ error: 'Invalid video filename.' });
    }
    const resolvedPath = path.resolve(VIDEOS_DIR, filename);
    if (!resolvedPath.startsWith(VIDEOS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: 'Video file not found.' });
    }
    res.sendFile(resolvedPath);
  });

  app.post('/api/automation/runs/:id/publish', async (req, res) => {
    try {
      const run = getPipelineRun(req.params.id);
      if (!run || !run.videoFilename || !run.script) {
        return res.status(404).json({ error: 'Rendered video run not found.' });
      }
      const resolvedPath = path.resolve(VIDEOS_DIR, run.videoFilename);
      if (!resolvedPath.startsWith(VIDEOS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
        return res.status(404).json({ error: 'Video file missing on disk.' });
      }
      const settings = getAutomationSettings();
      const uploaded = await uploadVideoToYouTube({
        filePath: resolvedPath,
        title: run.script.youtubeTitle || 'Daily Top 2 Stock Market Stories',
        description: run.script.youtubeDescription || '',
        tags: run.script.youtubeTags || ['stock market', 'investing'],
        privacyStatus: settings.privacyStatus,
      });

      const updated = updatePipelineRun(run.id, {
        youtubeVideoId: uploaded.videoId,
        youtubeUrl: uploaded.url,
        youtubeStatus: settings.privacyStatus,
        logMessage: { step: 'youtube', message: `Published to YouTube: ${uploaded.url}` },
      });

      res.json({ run: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'YouTube upload failed.' });
    }
  });

  app.get('/api/youtube/auth-url', (req, res) => {
    try {
      const origin = typeof req.query.origin === 'string' ? req.query.origin : undefined;
      const result = createYouTubeAuthUrl(origin);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'YouTube OAuth not configured.' });
    }
  });

  app.get(['/auth/youtube/callback', '/auth/youtube/callback/'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';

    if (errParam || !code || !state) {
      const message = errParam || 'Missing authorization code or state.';
      return res.status(400).send(`<!doctype html><html><body style="background:#090c10;color:#fff;font-family:sans-serif;padding:24px;">
        <script>
          if (window.opener) {
            window.opener.postMessage({ type: 'YOUTUBE_OAUTH_ERROR', error: ${JSON.stringify(message)} }, '*');
            window.close();
          }
        </script>
        <p>YouTube authorization did not complete: ${message.replace(/</g, '&lt;')}</p>
      </body></html>`);
    }

    try {
      const { channelTitle } = await handleYouTubeOAuthCallback(code, state);
      res.send(`<!doctype html><html><body style="background:#090c10;color:#fff;font-family:sans-serif;padding:24px;">
        <script>
          if (window.opener) {
            window.opener.postMessage({ type: 'YOUTUBE_OAUTH_SUCCESS', channelTitle: ${JSON.stringify(channelTitle)} }, '*');
            window.close();
          } else {
            window.location.href = '/';
          }
        </script>
        <p>Connected YouTube channel: ${channelTitle.replace(/</g, '&lt;')}. You may close this window.</p>
      </body></html>`);
    } catch (err: any) {
      const msg = err?.message || 'OAuth exchange failed.';
      res.status(500).send(`<!doctype html><html><body style="background:#090c10;color:#fff;font-family:sans-serif;padding:24px;">
        <script>
          if (window.opener) {
            window.opener.postMessage({ type: 'YOUTUBE_OAUTH_ERROR', error: ${JSON.stringify(msg)} }, '*');
            window.close();
          }
        </script>
        <p>Error connecting YouTube: ${msg.replace(/</g, '&lt;')}</p>
      </body></html>`);
    }
  });

  app.post('/api/youtube/disconnect', (_req, res) => {
    disconnectYouTube();
    res.json({ ok: true });
  });

  // Vite development or production assets serving
  if (process.env.NODE_ENV !== "production") {
    console.log('Mounting development Vite middleware...');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    console.log('Serving production static build contents...');
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ASET Server running on http://localhost:${PORT}`);
    initScheduler();
  });
}

startServer();
