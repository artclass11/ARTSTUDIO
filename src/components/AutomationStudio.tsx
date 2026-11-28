import { useEffect, useState, useCallback } from 'react';
import {
  Play,
  Youtube,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Download,
  ExternalLink,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Unlink,
  Upload,
  Copy,
  Check,
} from 'lucide-react';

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
  updatedAt: string;
}

export interface YouTubeStatus {
  configuredOAuth: boolean;
  connected: boolean;
  hasOfflineRefresh: boolean;
  channelId: string | null;
  channelTitle: string | null;
  channelThumbnail: string | null;
  updatedAt: string | null;
}

export interface StoryItem {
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

export interface PipelineRun {
  id: string;
  runDate: string;
  triggerType: 'scheduled' | 'manual';
  status: 'running' | 'completed' | 'failed';
  currentStep: string;
  stories: StoryItem[] | null;
  script: {
    marketDate: string;
    marketPulse: string;
    youtubeTitle: string;
    youtubeDescription: string;
    youtubeTags: string[];
    sources?: { title: string; uri: string }[];
  } | null;
  videoFilename: string | null;
  durationSec: number | null;
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  youtubeStatus: string | null;
  errorMessage: string | null;
  logs: { timestamp: string; step: string; message: string }[];
  createdAt: string;
  completedAt: string | null;
}

const CRON_PRESETS = [
  { label: 'Weekdays 4:30 PM ET (Market Close)', cron: '30 16 * * 1-5', tz: 'America/New_York' },
  { label: 'Weekdays 8:30 AM ET (Pre-Market)', cron: '30 8 * * 1-5', tz: 'America/New_York' },
  { label: 'Daily 6:00 PM ET (Every Day)', cron: '0 18 * * *', tz: 'America/New_York' },
  { label: 'Daily 9:00 AM UTC (London Open)', cron: '0 9 * * *', tz: 'Europe/London' },
];

const PIPELINE_STEPS = [
  { id: 'research', label: '01 Market Search' },
  { id: 'tts', label: '02 AI Narration' },
  { id: 'render', label: '03 MP4 Render' },
  { id: 'youtube', label: '04 YouTube Upload' },
];

function stepIndex(step: string, status: string): number {
  if (status === 'completed' || step === 'done') return 4;
  const idx = PIPELINE_STEPS.findIndex((s) => s.id === step);
  return idx === -1 ? 0 : idx;
}

export default function AutomationStudio({
  externalTriggerCount,
  onTriggerStateChange,
}: {
  externalTriggerCount: number;
  onTriggerStateChange?: (isRunning: boolean) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [youtube, setYoutube] = useState<YouTubeStatus | null>(null);
  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  const [savingSettings, setSavingSettings] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isPublishingRunId, setIsPublishingRunId] = useState<string | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [guideTab, setGuideTab] = useState<'app' | 'github'>('app');
  const [copiedWorkflow, setCopiedWorkflow] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/automation/status');
      if (!res.ok) throw new Error('Failed to load automation studio status.');
      const data = await res.json();
      setSettings(data.settings);
      setYoutube(data.youtube);
      setRuns(data.runs || []);
      setActiveRunId(data.activeRunId || null);
      setSelectedRunId((prev) => prev || data.activeRunId || data.runs?.[0]?.id || null);
      onTriggerStateChange?.(Boolean(data.activeRunId));
    } catch (err: any) {
      setActionError(err.message || 'Unable to load automation status.');
    } finally {
      setLoading(false);
    }
  }, [onTriggerStateChange]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Listen for OAuth popup completion via postMessage
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!event.origin.endsWith('.run.app') && !event.origin.includes('localhost')) {
        return;
      }
      if (event.data?.type === 'YOUTUBE_OAUTH_SUCCESS') {
        setActionError(null);
        fetchStatus();
      } else if (event.data?.type === 'YOUTUBE_OAUTH_ERROR') {
        setActionError(event.data.error || 'YouTube authorization failed.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fetchStatus]);

  // Poll active running job
  useEffect(() => {
    if (!activeRunId) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/automation/runs/${activeRunId}`);
        if (!res.ok) return;
        const { run } = await res.json();
        setRuns((prev) => {
          const exists = prev.some((r) => r.id === run.id);
          return exists ? prev.map((r) => (r.id === run.id ? run : r)) : [run, ...prev];
        });
        if (run.status !== 'running') {
          setActiveRunId(null);
          onTriggerStateChange?.(false);
          fetchStatus();
        }
      } catch {
        // ignore transient polling error
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [activeRunId, fetchStatus, onTriggerStateChange]);

  const handleRunNow = useCallback(async () => {
    setActionError(null);
    try {
      const res = await fetch('/api/automation/run', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to start pipeline.');
      }
      const run: PipelineRun = data.run;
      setActiveRunId(run.id);
      setSelectedRunId(run.id);
      setRuns((prev) => [run, ...prev]);
      onTriggerStateChange?.(true);
    } catch (err: any) {
      setActionError(err.message || 'Could not trigger pipeline.');
    }
  }, [onTriggerStateChange]);

  // Trigger from top bar CTA if clicked
  useEffect(() => {
    if (externalTriggerCount > 0) {
      handleRunNow();
    }
  }, [externalTriggerCount, handleRunNow]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setSaveMessage(null);
    setActionError(null);
    try {
      const res = await fetch('/api/automation/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save schedule.');
      setSettings(data.settings);
      setSaveMessage(
        data.settings.enabled
          ? 'Autonomous daily schedule saved and active.'
          : 'Schedule settings saved (automation paused).'
      );
      setTimeout(() => setSaveMessage(null), 4000);
    } catch (err: any) {
      setActionError(err.message || 'Failed to save schedule settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleConnectYouTube = async () => {
    setActionError(null);
    try {
      const origin = encodeURIComponent(window.location.origin);
      const res = await fetch(`/api/youtube/auth-url?origin=${origin}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to generate YouTube OAuth URL.');
      }
      const popup = window.open(data.url, 'youtube_oauth', 'width=600,height=720');
      if (!popup) {
        setActionError('Popup was blocked by your browser. Please allow popups and try again.');
      }
    } catch (err: any) {
      setActionError(err.message || 'Could not start YouTube connection.');
    }
  };

  const handleDisconnectYouTube = async () => {
    setActionError(null);
    await fetch('/api/youtube/disconnect', { method: 'POST' });
    fetchStatus();
  };

  const handleManualPublish = async (runId: string) => {
    setIsPublishingRunId(runId);
    setActionError(null);
    try {
      const res = await fetch(`/api/automation/runs/${runId}/publish`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload to YouTube failed.');
      setRuns((prev) => prev.map((r) => (r.id === runId ? data.run : r)));
    } catch (err: any) {
      setActionError(err.message || 'Failed to publish video to YouTube.');
    } finally {
      setIsPublishingRunId(null);
    }
  };

  const selectedRun = runs.find((r) => r.id === selectedRunId) || runs[0] || null;
  const callbackUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/auth/youtube/callback`;

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-12 space-y-6">
        <div className="h-10 w-80 bg-white/5 rounded animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-[520px] bg-white/[0.03] border border-white/10 rounded-xl animate-pulse" />
          <div className="lg:col-span-5 h-[520px] bg-white/[0.03] border border-white/10 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 py-10 space-y-10">
      {/* Studio Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-white/10 pb-8">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-mono text-emerald-400 tracking-wide">
            Autonomous Market Broadcast Pipeline
          </p>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-white text-balance">
            Daily Top 2 Stock Market Stories &amp; YouTube Auto-Publisher
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            Researches today&apos;s top two stock market movers, synthesizes natural human neural narration, renders animated motion-graphics MP4 videos via open-source HyperFrames &amp; GSAP, and uploads to YouTube on your schedule without human intervention.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={fetchStatus}
            className="px-4 py-2.5 text-xs font-medium text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleRunNow}
            disabled={Boolean(activeRunId)}
            className="px-5 py-2.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {activeRunId ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Pipeline Running...</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>Run Pipeline Now</span>
              </>
            )}
          </button>
        </div>
      </div>

      {actionError && (
        <div className="p-4 bg-red-950/30 border border-red-500/30 rounded-xl flex items-start gap-3 text-sm text-red-200">
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-medium text-red-300">Pipeline Attention Required</p>
            <p className="text-xs text-red-200/80 leading-relaxed">{actionError}</p>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Active / Selected Run Output & Video Preview */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-[#0a0d12] border border-white/10 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {selectedRun ? `Broadcast Run · ${selectedRun.runDate}` : 'Broadcast Preview'}
                </h2>
                {selectedRun && (
                  <p className="text-xs text-slate-400 font-mono tabular-nums mt-1">
                    {selectedRun.triggerType === 'scheduled' ? 'Scheduled Cron' : 'Manual Trigger'}
                    {' · '}
                    {new Date(selectedRun.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {selectedRun.durationSec ? ` · ${selectedRun.durationSec}s MP4` : ''}
                  </p>
                )}
              </div>

              {selectedRun && (
                <div className="flex items-center gap-2 text-xs font-medium">
                  {selectedRun.status === 'completed' && (
                    <span className="flex items-center gap-1.5 text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                      Completed
                    </span>
                  )}
                  {selectedRun.status === 'running' && (
                    <span className="flex items-center gap-1.5 text-amber-400">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      In Progress
                    </span>
                  )}
                  {selectedRun.status === 'failed' && (
                    <span className="flex items-center gap-1.5 text-red-400">
                      <AlertCircle className="w-4 h-4" />
                      Failed
                    </span>
                  )}
                </div>
              )}
            </div>

            {!selectedRun ? (
              <div className="py-16 text-center space-y-4">
                <p className="text-sm text-slate-300 font-medium">No daily stock videos generated yet</p>
                <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                  Click &ldquo;Run Pipeline Now&rdquo; to generate today&apos;s Top 2 stock market stories video immediately, or enable the daily schedule on the right for hands-free automation.
                </p>
                <button
                  type="button"
                  onClick={handleRunNow}
                  className="px-5 py-2.5 text-xs font-semibold bg-white text-slate-950 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  Generate First Daily Video
                </button>
              </div>
            ) : (
              <>
                {/* 4-Step Progress Tracker */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {PIPELINE_STEPS.map((st, idx) => {
                    const currentIdx = stepIndex(selectedRun.currentStep, selectedRun.status);
                    const isDone = selectedRun.status === 'completed' || idx < currentIdx;
                    const isCurrent = selectedRun.status === 'running' && idx === currentIdx;
                    const isFailedHere = selectedRun.status === 'failed' && idx === currentIdx;

                    return (
                      <div
                        key={st.id}
                        className={`px-3 py-2.5 rounded-lg border text-xs font-mono transition-colors ${
                          isDone
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : isCurrent
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                            : isFailedHere
                            ? 'border-red-500/40 bg-red-500/10 text-red-300'
                            : 'border-white/5 bg-white/[0.02] text-slate-500'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate">{st.label}</span>
                          {isCurrent && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                          {isDone && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {selectedRun.errorMessage && (
                  <div className="p-3.5 rounded-lg bg-red-950/30 border border-red-500/30 text-xs text-red-200 leading-relaxed">
                    {selectedRun.errorMessage}
                  </div>
                )}

                {/* Video Player & YouTube Status */}
                {selectedRun.videoFilename && (
                  <div className="space-y-4">
                    <div className="bg-black rounded-lg border border-white/10 overflow-hidden flex items-center justify-center">
                      <video
                        key={selectedRun.videoFilename}
                        controls
                        playsInline
                        preload="metadata"
                        src={`/api/automation/videos/${selectedRun.videoFilename}`}
                        className="max-h-[460px] w-auto mx-auto"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="text-xs text-slate-400">
                        {selectedRun.youtubeUrl ? (
                          <a
                            href={selectedRun.youtubeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-medium underline underline-offset-4"
                          >
                            <Youtube className="w-4 h-4" />
                            <span>Published on YouTube ({selectedRun.youtubeStatus})</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        ) : (
                          <span>
                            {selectedRun.youtubeStatus === 'skipped_not_connected'
                              ? 'Ready for YouTube · Connect channel to auto-publish'
                              : 'Rendered MP4 ready'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <a
                          href={`/api/automation/videos/${selectedRun.videoFilename}`}
                          download={selectedRun.videoFilename}
                          className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 rounded-lg transition-colors flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download MP4</span>
                        </a>

                        {!selectedRun.youtubeUrl && youtube?.connected && (
                          <button
                            type="button"
                            onClick={() => handleManualPublish(selectedRun.id)}
                            disabled={isPublishingRunId === selectedRun.id}
                            className="px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                          >
                            {isPublishingRunId === selectedRun.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            <span>Upload to YouTube</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Top 2 Stories Cards */}
                {selectedRun.stories && selectedRun.stories.length > 0 && (
                  <div className="space-y-4 pt-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-white">Today&apos;s Top 2 Market Stories</h3>
                      {selectedRun.script?.marketPulse && (
                        <span className="text-xs font-mono text-slate-400 tabular-nums">
                          {selectedRun.script.marketPulse}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {selectedRun.stories.map((story) => (
                        <div
                          key={story.rank}
                          className="p-4 rounded-lg border border-white/10 bg-white/[0.02] space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-xs font-mono text-slate-400">
                                Story 0{story.rank} · {story.companyName}
                              </p>
                              <p className="text-xl font-bold font-mono text-white mt-0.5">{story.ticker}</p>
                            </div>
                            <div
                              className={`flex items-center gap-1 text-sm font-mono font-semibold tabular-nums ${
                                story.isPositive ? 'text-emerald-400' : 'text-red-400'
                              }`}
                            >
                              {story.isPositive ? (
                                <TrendingUp className="w-4 h-4" />
                              ) : (
                                <TrendingDown className="w-4 h-4" />
                              )}
                              <span>{story.priceChangePct}</span>
                            </div>
                          </div>

                          <p className="text-sm font-medium text-white leading-snug">{story.headline}</p>
                          <p className="text-xs font-mono text-slate-400 tabular-nums">
                            {story.metricLabel}: <span className="text-slate-200">{story.metricValue}</span>
                          </p>

                          <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed pt-1">
                            {story.summaryPoints?.slice(0, 3).map((pt, i) => (
                              <li key={i} className="flex gap-2">
                                <span className="font-mono text-slate-500">0{i + 1}</span>
                                <span>{pt}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>

                    {selectedRun.script?.youtubeTitle && (
                      <div className="p-4 rounded-lg border border-white/10 bg-white/[0.015] space-y-2">
                        <p className="text-xs font-mono text-slate-400">Generated YouTube Title &amp; Sources</p>
                        <p className="text-sm font-medium text-white">{selectedRun.script.youtubeTitle}</p>
                        {selectedRun.script.sources && selectedRun.script.sources.length > 0 && (
                          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-slate-400">
                            {selectedRun.script.sources.slice(0, 4).map((src, i) => (
                              <a
                                key={i}
                                href={src.uri}
                                target="_blank"
                                rel="noreferrer"
                                className="hover:text-white underline underline-offset-2 truncate max-w-[220px]"
                              >
                                {src.title}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Execution Logs */}
                {selectedRun.logs && selectedRun.logs.length > 0 && (
                  <div className="pt-2 border-t border-white/10 space-y-2">
                    <p className="text-xs font-mono text-slate-400">Pipeline Execution Log</p>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto font-mono text-xs">
                      {selectedRun.logs.map((entry, idx) => (
                        <div key={idx} className="flex gap-3 text-slate-400">
                          <span className="text-slate-600 tabular-nums shrink-0">
                            {new Date(entry.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </span>
                          <span className="text-slate-300">{entry.message}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right 5 cols: YouTube Connection + Daily Autonomous Schedule */}
        <div className="lg:col-span-5 space-y-6">
          {/* YouTube Channel Integration */}
          <div className="bg-[#0a0d12] border border-white/10 rounded-xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 shrink-0">
                  <Youtube className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">YouTube Auto-Publish</h2>
                  <p className="text-xs text-slate-400">
                    {youtube?.connected
                      ? 'One-time authorization active for unattended uploads'
                      : 'Authorize channel once for hands-free daily uploads'}
                  </p>
                </div>
              </div>
            </div>

            {youtube?.connected ? (
              <div className="p-4 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {youtube.channelThumbnail && (
                    <img
                      src={youtube.channelThumbnail}
                      alt={youtube.channelTitle || 'YouTube channel'}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-full border border-white/15 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">
                      {youtube.channelTitle || 'Connected YouTube Channel'}
                    </p>
                    <p className="text-xs text-emerald-400 font-mono">
                      {youtube.hasOfflineRefresh ? 'Offline refresh token stored' : 'Access token active'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDisconnectYouTube}
                  className="px-3 py-1.5 text-xs text-slate-300 hover:text-white border border-white/10 hover:border-white/25 rounded-lg transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={handleConnectYouTube}
                  disabled={!youtube?.configuredOAuth}
                  className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 disabled:bg-white/10 disabled:text-slate-400 text-white transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Youtube className="w-4 h-4" />
                  <span>
                    {youtube?.configuredOAuth
                      ? 'Connect YouTube Channel (One-Time Setup)'
                      : 'Add YouTube OAuth Credentials in Secrets'}
                  </span>
                </button>

                {!youtube?.configuredOAuth && (
                  <div className="p-4 rounded-lg border border-white/10 bg-white/[0.02] space-y-3 text-xs text-slate-400 leading-relaxed">
                    <p className="font-medium text-slate-200">One-time YouTube API setup:</p>
                    <ol className="list-decimal pl-4 space-y-1.5">
                      <li>
                        Enable <strong className="text-slate-200">YouTube Data API v3</strong> in Google Cloud Console and create an OAuth 2.0 Web Client.
                      </li>
                      <li>
                        Add this authorized redirect URI:
                        <div className="mt-1 flex items-center gap-2">
                          <code className="flex-1 bg-black/60 border border-white/10 rounded px-2 py-1 text-[11px] font-mono text-emerald-300 truncate">
                            {callbackUrl}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(callbackUrl);
                              setCopiedCallback(true);
                              setTimeout(() => setCopiedCallback(false), 2000);
                            }}
                            className="p-1.5 border border-white/10 rounded hover:bg-white/5 text-slate-300 cursor-pointer"
                            aria-label="Copy callback URL"
                          >
                            {copiedCallback ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </li>
                      <li>
                        Set <code className="font-mono text-slate-200">YOUTUBE_CLIENT_ID</code> and{' '}
                        <code className="font-mono text-slate-200">YOUTUBE_CLIENT_SECRET</code> in Settings &gt; Secrets, then click Connect above.
                      </li>
                    </ol>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Autonomous Daily Schedule Settings */}
          {settings && (
            <form
              onSubmit={handleSaveSettings}
              className="bg-[#0a0d12] border border-white/10 rounded-xl p-6 space-y-5"
            >
              <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-white/[0.04] border border-white/10 flex items-center justify-center text-slate-200">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-white">Daily Automation Schedule</h2>
                    <p className="text-xs text-slate-400">Runs headlessly on server cron</p>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={settings.enabled}
                    onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
                    className="sr-only"
                  />
                  <span
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 flex items-center ${
                      settings.enabled ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
                    }`}
                  >
                    <span className="w-5 h-5 rounded-full bg-white shadow" />
                  </span>
                  <span className="text-xs font-medium text-slate-200">
                    {settings.enabled ? 'Active' : 'Paused'}
                  </span>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 block">Generation Engine</label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-black/50 border border-white/10 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, engineMode: 'free' })}
                    className={`py-1.5 px-2 text-xs rounded transition-colors cursor-pointer ${
                      settings.engineMode === 'free'
                        ? 'bg-emerald-400 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Free Engine ($0 · No Key)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, engineMode: 'gemini' })}
                    className={`py-1.5 px-2 text-xs rounded transition-colors cursor-pointer ${
                      settings.engineMode === 'gemini'
                        ? 'bg-white text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Gemini AI Engine
                  </button>
                </div>
              </div>

              {/* Schedule Presets */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-300 block">Schedule Preset</label>
                <div className="grid grid-cols-1 gap-2">
                  {CRON_PRESETS.map((preset) => {
                    const active =
                      settings.cronExpression === preset.cron && settings.timezone === preset.tz;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setSettings({
                            ...settings,
                            cronExpression: preset.cron,
                            timezone: preset.tz,
                          })
                        }
                        className={`text-left px-3.5 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                          active
                            ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300 font-medium'
                            : 'border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300 block">Cron Expression</label>
                  <input
                    type="text"
                    value={settings.cronExpression}
                    onChange={(e) => setSettings({ ...settings, cronExpression: e.target.value })}
                    className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300 block">Timezone</label>
                  <input
                    type="text"
                    value={settings.timezone}
                    onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                    className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              {/* Format & Voice */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300 block">Video Format</label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-black/50 border border-white/10 rounded-lg">
                    {(['9:16', '16:9'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setSettings({ ...settings, videoFormat: fmt })}
                        className={`py-1.5 text-xs font-mono rounded transition-colors cursor-pointer ${
                          settings.videoFormat === fmt
                            ? 'bg-white text-slate-950 font-semibold'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {fmt === '9:16' ? '9:16 Short' : '16:9 Wide'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300 block">Anchor Voice</label>
                  <select
                    value={settings.voiceName}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        voiceName: e.target.value as AutomationSettings['voiceName'],
                      })
                    }
                    className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                  >
                    <option value="Charon">Charon · Christopher Neural (Anchor)</option>
                    <option value="Kore">Kore · Aria Neural (Broadcast)</option>
                    <option value="Fenrir">Fenrir · Guy Neural (Analyst)</option>
                    <option value="Puck">Puck · Jenny Neural (Shorts Host)</option>
                    <option value="Zephyr">Zephyr · Ryan Neural (Global)</option>
                  </select>
                </div>
              </div>

              {/* Privacy & Auto-Upload */}
              <div className="grid grid-cols-2 gap-3 items-end">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300 block">YouTube Visibility</label>
                  <select
                    value={settings.privacyStatus}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        privacyStatus: e.target.value as AutomationSettings['privacyStatus'],
                      })
                    }
                    className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                  >
                    <option value="public">Public</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="private">Private</option>
                  </select>
                </div>

                <label className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-white/10 bg-black/40 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={settings.autoPublishYouTube}
                    onChange={(e) =>
                      setSettings({ ...settings, autoPublishYouTube: e.target.checked })
                    }
                    className="accent-emerald-400"
                  />
                  <span className="text-xs text-slate-200">Auto-upload to YouTube</span>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 block">Daily Story Focus</label>
                <input
                  type="text"
                  value={settings.customFocus}
                  onChange={(e) => setSettings({ ...settings, customFocus: e.target.value })}
                  placeholder="US Equities, S&P 500, & Major Tech Movers"
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              {saveMessage && (
                <p className="text-xs text-emerald-400 font-medium">{saveMessage}</p>
              )}

              <button
                type="submit"
                disabled={savingSettings}
                className="w-full py-2.5 px-4 bg-white text-slate-950 hover:bg-slate-200 disabled:opacity-50 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
              >
                {savingSettings ? 'Saving Schedule...' : 'Save Automation Schedule'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Run History Table */}
      <div className="bg-[#0a0d12] border border-white/10 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Daily Automation Run History</h2>
          <span className="text-xs font-mono text-slate-400 tabular-nums">{runs.length} runs recorded</span>
        </div>

        {runs.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-400">
            Completed and scheduled daily video runs will appear here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-slate-400 font-mono">
                <tr>
                  <th className="px-6 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Trigger</th>
                  <th className="px-4 py-3 font-medium">Top 2 Tickers</th>
                  <th className="px-4 py-3 font-medium text-right">Duration</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-6 py-3 font-medium text-right">Output</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {runs.map((run) => {
                  const isSelected = selectedRun?.id === run.id;
                  const tickers = run.stories
                    ? run.stories.map((s) => `${s.ticker} (${s.priceChangePct})`).join(' · ')
                    : 'Pending';
                  return (
                    <tr
                      key={run.id}
                      onClick={() => setSelectedRunId(run.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-white/[0.05]' : 'hover:bg-white/[0.025]'
                      }`}
                    >
                      <td className="px-6 py-3.5 font-mono tabular-nums text-slate-200 whitespace-nowrap">
                        {run.runDate}
                      </td>
                      <td className="px-4 py-3.5 text-slate-300 capitalize whitespace-nowrap">
                        {run.triggerType}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-200 max-w-xs truncate">
                        {tickers}
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-right text-slate-300 whitespace-nowrap">
                        {run.durationSec ? `${run.durationSec}s` : '—'}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={
                            run.status === 'completed'
                              ? 'text-emerald-400 font-medium'
                              : run.status === 'running'
                              ? 'text-amber-400 font-medium'
                              : 'text-red-400 font-medium'
                          }
                        >
                          {run.status === 'completed'
                            ? 'Completed'
                            : run.status === 'running'
                            ? 'Running'
                            : 'Failed'}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                          {run.videoFilename && (
                            <a
                              href={`/api/automation/videos/${run.videoFilename}`}
                              download={run.videoFilename}
                              className="text-slate-300 hover:text-white underline underline-offset-2"
                            >
                              MP4
                            </a>
                          )}
                          {run.youtubeUrl && (
                            <a
                              href={run.youtubeUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-emerald-400 hover:text-emerald-300 underline underline-offset-2"
                            >
                              YouTube
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 100% Free Solution & Step-by-Step Setup Guide */}
      <div className="bg-[#0a0d12] border border-white/10 rounded-xl p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">100% Free Open-Source Stack &amp; Step-by-Step Setup ($0/month)</h2>
            <p className="text-xs text-slate-400">
              Zero API fees in Free Engine mode: live Yahoo/Google News feeds + Edge Neural human voices + HyperFrames GSAP motion video + free YouTube Data API v3 quota.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-black/50 border border-white/10 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setGuideTab('app')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                guideTab === 'app' ? 'bg-white text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Option A: In-App Setup
            </button>
            <button
              type="button"
              onClick={() => setGuideTab('github')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                guideTab === 'github' ? 'bg-white text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Option B: Free 24/7 GitHub Actions
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
          <div className="p-4 rounded-lg border border-white/10 bg-white/[0.02] space-y-1">
            <p className="font-mono text-emerald-400">01 · News &amp; Quotes</p>
            <p className="font-medium text-white">Public Feeds · $0</p>
            <p className="text-slate-400 leading-relaxed">Live Yahoo Finance movers + Google News RSS (or optional Gemini Search).</p>
          </div>
          <div className="p-4 rounded-lg border border-white/10 bg-white/[0.02] space-y-1">
            <p className="font-mono text-emerald-400">02 · Neural Voice</p>
            <p className="font-medium text-white">Edge Neural TTS · $0</p>
            <p className="text-slate-400 leading-relaxed">Natural human neural voices (<code className="font-mono text-slate-200">msedge-tts</code>) + studio loudnorm.</p>
          </div>
          <div className="p-4 rounded-lg border border-white/10 bg-white/[0.02] space-y-1">
            <p className="font-mono text-emerald-400">03 · Motion Video</p>
            <p className="font-medium text-white">HyperFrames + GSAP · $0</p>
            <p className="text-slate-400 leading-relaxed">Open-source HTML/GSAP animated charts, tickers, captions &amp; FFmpeg MP4.</p>
          </div>
          <div className="p-4 rounded-lg border border-white/10 bg-white/[0.02] space-y-1">
            <p className="font-mono text-emerald-400">04 · YouTube Upload</p>
            <p className="font-medium text-white">YouTube Data API v3 · $0</p>
            <p className="text-slate-400 leading-relaxed">10,000 free quota units/day (~6 free daily video uploads).</p>
          </div>
        </div>

        {guideTab === 'app' ? (
          <ol className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300 leading-relaxed">
            <li className="p-4 rounded-lg border border-white/10 bg-black/40 space-y-2">
              <p className="font-semibold text-white">Step 1 · Free Gemini API Key</p>
              <p className="text-slate-400">
                Ensure <code className="font-mono text-slate-200">GEMINI_API_KEY</code> is set in AI Studio <strong>Settings &gt; Secrets</strong> using a free key from Google AI Studio (<span className="text-slate-200">aistudio.google.com/app/apikey</span>).
              </p>
            </li>
            <li className="p-4 rounded-lg border border-white/10 bg-black/40 space-y-2">
              <p className="font-semibold text-white">Step 2 · Free YouTube OAuth App</p>
              <p className="text-slate-400">
                In Google Cloud Console (no credit card required), create a project, enable <strong>YouTube Data API v3</strong>, set OAuth Consent Screen to <strong>External</strong> + add your email under <strong>Test users</strong>, and create an <strong>OAuth 2.0 Web Client</strong>.
              </p>
            </li>
            <li className="p-4 rounded-lg border border-white/10 bg-black/40 space-y-2">
              <p className="font-semibold text-white">Step 3 · Add Redirect URI &amp; Secrets</p>
              <p className="text-slate-400">
                Paste <code className="font-mono text-emerald-300 break-all">{callbackUrl}</code> into Authorized Redirect URIs, then add <code className="font-mono text-slate-200">YOUTUBE_CLIENT_ID</code> and <code className="font-mono text-slate-200">YOUTUBE_CLIENT_SECRET</code> in <strong>Settings &gt; Secrets</strong>.
              </p>
            </li>
            <li className="p-4 rounded-lg border border-white/10 bg-black/40 space-y-2">
              <p className="font-semibold text-white">Step 4 · Connect Once &amp; Enable Schedule</p>
              <p className="text-slate-400">
                Click <strong>Connect YouTube Channel</strong> once to store an offline refresh token, switch <strong>Daily Automation Schedule</strong> to <strong>Active</strong>, and click <strong>Save Automation Schedule</strong>.
              </p>
            </li>
          </ol>
        ) : (
          <div className="space-y-4 text-xs text-slate-300 leading-relaxed">
            <p className="text-slate-400">
              Preview containers sleep when inactive. For <strong>100% free 24/7 daily cloud execution without keeping any computer on</strong>, export this project to GitHub and let GitHub Actions (2,000 free min/month) run the included workflow <code className="font-mono text-slate-200">.github/workflows/daily-stock-youtube.yml</code> every weekday automatically:
            </p>
            <ol className="list-decimal pl-5 space-y-1.5 text-slate-300">
              <li>Export this app to a GitHub repository.</li>
              <li>Get a free YouTube offline refresh token once via <span className="font-mono text-slate-200">developers.google.com/oauthplayground</span> (click Gear icon &rarr; check <em>Use your own OAuth credentials</em> &rarr; authorize scope <code className="font-mono text-emerald-300">https://www.googleapis.com/auth/youtube.upload</code> &rarr; Exchange code for tokens).</li>
              <li>In GitHub Repo &rarr; <strong>Settings &gt; Secrets and variables &gt; Actions</strong>, add: <code className="font-mono text-slate-200">GEMINI_API_KEY</code>, <code className="font-mono text-slate-200">YOUTUBE_CLIENT_ID</code>, <code className="font-mono text-slate-200">YOUTUBE_CLIENT_SECRET</code>, and <code className="font-mono text-slate-200">YOUTUBE_REFRESH_TOKEN</code>.</li>
              <li>Open the GitHub <strong>Actions</strong> tab &rarr; select <strong>Daily Top 2 Stock Market Video &amp; YouTube Auto-Post</strong> &rarr; click <strong>Run workflow</strong> to test, then it runs automatically Mon–Fri at 4:30 PM EST!</li>
            </ol>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="font-mono text-slate-400">Included file: .github/workflows/daily-stock-youtube.yml</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText('npx tsx scripts/run-daily-cli.ts');
                  setCopiedWorkflow(true);
                  setTimeout(() => setCopiedWorkflow(false), 2000);
                }}
                className="px-3 py-1.5 border border-white/10 rounded-lg hover:bg-white/5 text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                {copiedWorkflow ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedWorkflow ? 'Copied CLI Command' : 'Copy CLI Command'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
