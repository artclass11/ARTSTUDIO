import crypto from 'crypto';
import cron, { ScheduledTask } from 'node-cron';
import { GoogleGenAI, Type } from '@google/genai';
import {
  AutomationSettings,
  createPipelineRun,
  getAutomationSettings,
  getPipelineRun,
  markStaleRunsAsFailed,
  PipelineRunRecord,
  updatePipelineRun,
} from './db.js';
import { DailyStoryboard, renderBroadcastVideo } from './videoBuilder.js';
import { getPublicYouTubeStatus, uploadVideoToYouTube } from './youtube.js';
import { fetchFreeDailyStoryboard, generateFreeVoiceoverWav } from './freeMarketFeed.js';

function getGeminiClient(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is missing. Please configure it in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let activeRunId: string | null = null;
let scheduledTask: ScheduledTask | null = null;

export function getActiveRunId(): string | null {
  return activeRunId;
}

export function initScheduler(): void {
  markStaleRunsAsFailed();
  rescheduleAutomationJob();
}

export function rescheduleAutomationJob(): void {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }

  const settings = getAutomationSettings();
  if (!settings.enabled) {
    console.log('[ASET Automation] Daily scheduler is paused.');
    return;
  }

  if (!cron.validate(settings.cronExpression)) {
    console.error(`[ASET Automation] Invalid cron expression: ${settings.cronExpression}`);
    return;
  }

  scheduledTask = cron.schedule(
    settings.cronExpression,
    () => {
      console.log(`[ASET Automation] Triggering scheduled daily stock video run (${settings.cronExpression} ${settings.timezone})`);
      void triggerDailyPipeline('scheduled').catch((err) => {
        console.error('[ASET Automation] Scheduled run failed:', err);
      });
    },
    {
      timezone: settings.timezone || 'America/New_York',
    }
  );

  console.log(`[ASET Automation] Daily scheduler active: "${settings.cronExpression}" (${settings.timezone})`);
}

async function generateTtsWav(ai: GoogleGenAI, text: string, voiceName: string): Promise<Buffer> {
  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text,
            speechMetadata: {
              style: 'Crisp, confident financial news broadcast anchor with clear pacing',
            },
          } as any,
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Gemini TTS did not return audio data.');
  }
  return Buffer.from(base64Audio, 'base64');
}

async function fetchTopTwoStoriesAndBuildStoryboard(
  ai: GoogleGenAI,
  settings: AutomationSettings
): Promise<DailyStoryboard> {
  const todayStr = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: settings.timezone || 'America/New_York',
  });

  const researchPrompt = `Today is ${todayStr}.
Search real-time financial news and market data to identify the TOP 2 MOST IMPORTANT STOCK MARKET STORIES right now (focus: ${settings.customFocus}).

For each of the top 2 stories, gather:
1. Exact primary stock ticker symbol (e.g. NVDA, AAPL, TSLA, MSFT, SPY) and full company or index name
2. Latest real percentage move or price reaction (e.g., "+4.82%" or "-3.15%")
3. Key financial catalyst (earnings beat/miss, Fed/macro decision, guidance raise, M&A, regulatory ruling, product catalyst)
4. One concrete quantitative KPI/metric (e.g., "Q3 Revenue: $35.1B (+94% YoY)" or "10Y Yield: 4.18%")
5. Three concise factual takeaway bullets with real figures
6. Recent 7-point intraday or 7-day price trend series (realistic numbers reflecting the actual recent price trajectory)
7. Also summarize the overall market pulse (S&P 500, NASDAQ, Dow or key benchmark moves today).

Be 100% factual based on verified search results. Do not fabricate numbers.`;

  const groundedRes = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: researchPrompt,
    config: {
      tools: [{ googleSearch: {} }],
    },
  });

  const groundedText = groundedRes.text || '';
  if (!groundedText.trim()) {
    throw new Error('Search-grounded stock market research returned empty content.');
  }

  const chunks = groundedRes.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const sources: { title: string; uri: string }[] = [];
  for (const c of chunks) {
    if (c.web?.uri && !sources.some((s) => s.uri === c.web?.uri)) {
      sources.push({
        title: c.web.title || 'Market Source',
        uri: c.web.uri,
      });
    }
  }

  const isShort = settings.videoFormat === '9:16';
  const durationTarget = isShort
    ? 'Keep total spoken script crisp for a ~45-55 second YouTube Short: intro ~18 words, story1 ~45 words, story2 ~45 words, outro ~16 words.'
    : 'Keep total spoken script broadcast-paced for a ~70-85 second YouTube daily briefing: intro ~25 words, story1 ~65 words, story2 ~65 words, outro ~22 words.';

  const storyboardRes = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Convert this verified real-time stock market research for ${todayStr} into a structured broadcast storyboard and YouTube metadata JSON.
${durationTarget}
${isShort ? 'Include #Shorts at the end of youtubeTitle and in youtubeTags.' : ''}

VERIFIED MARKET RESEARCH:
${groundedText}`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          marketDate: { type: Type.STRING },
          marketPulse: { type: Type.STRING },
          youtubeTitle: { type: Type.STRING },
          youtubeDescription: { type: Type.STRING },
          youtubeTags: { type: Type.ARRAY, items: { type: Type.STRING } },
          intro: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              subheadline: { type: Type.STRING },
              narration: { type: Type.STRING },
            },
            required: ['headline', 'subheadline', 'narration'],
          },
          story1: {
            type: Type.OBJECT,
            properties: {
              rank: { type: Type.INTEGER },
              ticker: { type: Type.STRING },
              companyName: { type: Type.STRING },
              priceChangePct: { type: Type.STRING },
              isPositive: { type: Type.BOOLEAN },
              metricLabel: { type: Type.STRING },
              metricValue: { type: Type.STRING },
              headline: { type: Type.STRING },
              summaryPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              chartPoints: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              narration: { type: Type.STRING },
            },
            required: [
              'rank',
              'ticker',
              'companyName',
              'priceChangePct',
              'isPositive',
              'metricLabel',
              'metricValue',
              'headline',
              'summaryPoints',
              'chartPoints',
              'narration',
            ],
          },
          story2: {
            type: Type.OBJECT,
            properties: {
              rank: { type: Type.INTEGER },
              ticker: { type: Type.STRING },
              companyName: { type: Type.STRING },
              priceChangePct: { type: Type.STRING },
              isPositive: { type: Type.BOOLEAN },
              metricLabel: { type: Type.STRING },
              metricValue: { type: Type.STRING },
              headline: { type: Type.STRING },
              summaryPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              chartPoints: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              narration: { type: Type.STRING },
            },
            required: [
              'rank',
              'ticker',
              'companyName',
              'priceChangePct',
              'isPositive',
              'metricLabel',
              'metricValue',
              'headline',
              'summaryPoints',
              'chartPoints',
              'narration',
            ],
          },
          outro: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              narration: { type: Type.STRING },
            },
            required: ['headline', 'narration'],
          },
        },
        required: [
          'marketDate',
          'marketPulse',
          'youtubeTitle',
          'youtubeDescription',
          'youtubeTags',
          'intro',
          'story1',
          'story2',
          'outro',
        ],
      },
    },
  });

  const parsed = JSON.parse((storyboardRes.text || '{}').trim());
  const sourceBlock =
    sources.length > 0
      ? `\n\nSources:\n${sources.slice(0, 5).map((s) => `- ${s.title}: ${s.uri}`).join('\n')}`
      : '';

  return {
    ...parsed,
    story1: { ...parsed.story1, rank: 1 },
    story2: { ...parsed.story2, rank: 2 },
    sources: sources.slice(0, 6),
    youtubeDescription: `${parsed.youtubeDescription}${sourceBlock}\n\nDisclaimer: Automated financial news summary for informational purposes only. Not financial advice.`,
  };
}

async function executePipelineRun(runId: string): Promise<PipelineRunRecord> {
  try {
    const settings = getAutomationSettings();
    const useFreeEngine = settings.engineMode === 'free';

    // Step 1 & 2: Research & Storyboard
    updatePipelineRun(runId, {
      currentStep: 'research',
      logMessage: {
        step: 'research',
        message: useFreeEngine
          ? 'Fetching live market quotes & Google News RSS for Top 2 movers (Free $0 Engine)...'
          : `Searching live market data with Gemini for Top 2 stories (${settings.customFocus})...`,
      },
    });

    const ai = useFreeEngine ? null : getGeminiClient();
    const storyboard = useFreeEngine
      ? await fetchFreeDailyStoryboard(settings)
      : await fetchTopTwoStoriesAndBuildStoryboard(ai!, settings);

    updatePipelineRun(runId, {
      currentStep: 'tts',
      stories: [storyboard.story1, storyboard.story2],
      script: storyboard,
      logMessage: {
        step: 'research',
        message: `Selected #1 ${storyboard.story1.ticker} (${storyboard.story1.priceChangePct}) and #2 ${storyboard.story2.ticker} (${storyboard.story2.priceChangePct}).`,
      },
    });

    // Step 3: Generate Voiceovers
    updatePipelineRun(runId, {
      logMessage: {
        step: 'tts',
        message: useFreeEngine
          ? `Synthesizing natural Edge Neural voiceover (preset: ${settings.voiceName})...`
          : `Synthesizing Gemini AI news anchor narration (voice: ${settings.voiceName})...`,
      },
    });

    const ttsFn = (text: string) =>
      useFreeEngine
        ? generateFreeVoiceoverWav(text, settings.voiceName, settings.videoFormat)
        : generateTtsWav(ai!, text, settings.voiceName);

    const wavIntro = await ttsFn(storyboard.intro.narration);
    const wavStory1 = await ttsFn(storyboard.story1.narration);
    const wavStory2 = await ttsFn(storyboard.story2.narration);
    const wavOutro = await ttsFn(storyboard.outro.narration);

    // Step 4: Render Broadcast MP4 Video
    updatePipelineRun(runId, {
      currentStep: 'render',
      logMessage: {
        step: 'render',
        message: `Rendering animated ${settings.videoFormat} MP4 video with HyperFrames + GSAP...`,
      },
    });

    const rendered = await renderBroadcastVideo({
      runId,
      storyboard,
      audioWavBuffers: [wavIntro, wavStory1, wavStory2, wavOutro],
      videoFormat: settings.videoFormat,
    });

    updatePipelineRun(runId, {
      videoFilename: rendered.videoFilename,
      durationSec: rendered.durationSec,
      logMessage: {
        step: 'render',
        message: `Rendered ${rendered.videoFilename} (${rendered.durationSec}s via ${rendered.renderer}).`,
      },
    });

    // Step 5: Auto-Publish to YouTube if enabled and connected
    const ytStatus = getPublicYouTubeStatus();
    if (settings.autoPublishYouTube && ytStatus.connected) {
      updatePipelineRun(runId, {
        currentStep: 'youtube',
        logMessage: {
          step: 'youtube',
          message: `Uploading video to YouTube (${ytStatus.channelTitle || 'Connected Channel'}) as ${settings.privacyStatus}...`,
        },
      });

      const uploaded = await uploadVideoToYouTube({
        filePath: rendered.videoPath,
        title: storyboard.youtubeTitle,
        description: storyboard.youtubeDescription,
        tags: storyboard.youtubeTags,
        privacyStatus: settings.privacyStatus,
      });

      return updatePipelineRun(runId, {
        status: 'completed',
        currentStep: 'done',
        youtubeVideoId: uploaded.videoId,
        youtubeUrl: uploaded.url,
        youtubeStatus: settings.privacyStatus,
        completedAt: new Date().toISOString(),
        logMessage: {
          step: 'youtube',
          message: `Published autonomously to YouTube: ${uploaded.url}`,
        },
      })!;
    } else {
      const skipReason = !settings.autoPublishYouTube
        ? 'disabled_in_settings'
        : 'skipped_not_connected';
      return updatePipelineRun(runId, {
        status: 'completed',
        currentStep: 'done',
        youtubeStatus: skipReason,
        completedAt: new Date().toISOString(),
        logMessage: {
          step: 'done',
          message: !settings.autoPublishYouTube
            ? 'Video rendered locally. Auto-publish to YouTube is turned off in schedule settings.'
            : 'Video rendered locally. Connect your YouTube channel once to enable automatic uploads.',
        },
      })!;
    }
  } catch (err: any) {
    console.error(`[ASET Automation] Run ${runId} failed:`, err);
    return updatePipelineRun(runId, {
      status: 'failed',
      errorMessage: err?.message || 'Pipeline execution failed.',
      completedAt: new Date().toISOString(),
      logMessage: {
        step: 'error',
        message: err?.message || 'Unexpected pipeline error.',
      },
    })!;
  } finally {
    if (activeRunId === runId) {
      activeRunId = null;
    }
  }
}

export async function triggerDailyPipeline(triggerType: 'scheduled' | 'manual'): Promise<PipelineRunRecord> {
  if (activeRunId) {
    const current = getPipelineRun(activeRunId);
    if (current && current.status === 'running') {
      throw new Error('An automation pipeline run is already in progress.');
    }
  }

  const runId = crypto.randomUUID();
  activeRunId = runId;
  const initialRun = createPipelineRun(runId, triggerType);

  void executePipelineRun(runId);

  return initialRun;
}

export async function runDailyPipelineBlocking(triggerType: 'scheduled' | 'manual' = 'scheduled'): Promise<PipelineRunRecord> {
  const runId = crypto.randomUUID();
  activeRunId = runId;
  createPipelineRun(runId, triggerType);
  return executePipelineRun(runId);
}
