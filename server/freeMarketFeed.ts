import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { DailyStoryboard, StorySegment } from './videoBuilder.js';
import { AutomationSettings } from './db.js';

const execFileAsync = promisify(execFile);

const WATCHLIST = [
  { ticker: 'NVDA', name: 'NVIDIA' },
  { ticker: 'AAPL', name: 'Apple' },
  { ticker: 'MSFT', name: 'Microsoft' },
  { ticker: 'TSLA', name: 'Tesla' },
  { ticker: 'AMZN', name: 'Amazon' },
  { ticker: 'META', name: 'Meta' },
  { ticker: 'GOOGL', name: 'Alphabet' },
  { ticker: 'AMD', name: 'AMD' },
  { ticker: 'AVGO', name: 'Broadcom' },
  { ticker: 'NFLX', name: 'Netflix' },
  { ticker: 'JPM', name: 'JPMorgan' },
  { ticker: 'COST', name: 'Costco' },
];

const EDGE_VOICE_MAP: Record<string, string> = {
  Charon: 'en-US-ChristopherNeural',
  Kore: 'en-US-AriaNeural',
  Fenrir: 'en-US-GuyNeural',
  Puck: 'en-US-JennyNeural',
  Zephyr: 'en-GB-RyanNeural',
};

interface QuoteResult {
  ticker: string;
  name: string;
  price: number;
  prevClose: number;
  changePct: number;
  chartPoints: number[];
  volume: number;
}

interface NewsHeadline {
  title: string;
  link: string;
  source: string;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchYahooQuote(symbol: string, fallbackName: string): Promise<QuoteResult | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=7d&interval=1d`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const result = data?.chart?.result?.[0];
    if (!result) return null;

    const meta = result.meta || {};
    const closesRaw: (number | null)[] = result.indicators?.quote?.[0]?.close || [];
    const volumesRaw: (number | null)[] = result.indicators?.quote?.[0]?.volume || [];
    const closes = closesRaw.filter((n): n is number => typeof n === 'number' && !Number.isNaN(n));

    const price = Number(meta.regularMarketPrice ?? closes[closes.length - 1] ?? 0);
    const prevClose = Number(
      closes.length >= 2 ? closes[closes.length - 2] : meta.chartPreviousClose ?? meta.previousClose ?? price
    );
    if (!price || !prevClose) return null;

    const changePct = ((price - prevClose) / prevClose) * 100;
    const volume = Number(meta.regularMarketVolume ?? volumesRaw[volumesRaw.length - 1] ?? 0);

    return {
      ticker: symbol,
      name: meta.shortName || fallbackName,
      price,
      prevClose,
      changePct,
      chartPoints: closes.length >= 2 ? closes.slice(-7) : [prevClose, price],
      volume,
    };
  } catch {
    return null;
  }
}

async function fetchRssHeadlines(rssUrl: string, limit = 5): Promise<NewsHeadline[]> {
  try {
    const res = await fetch(rssUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items: NewsHeadline[] = [];
    const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];

    for (const block of itemMatches) {
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);
      if (!titleMatch) continue;

      let title = decodeHtmlEntities(titleMatch[1]);
      const source = sourceMatch ? decodeHtmlEntities(sourceMatch[1]) : 'Market News';
      title = title.replace(/\s+-\s+[^-]+$/, '').trim();

      const link = linkMatch ? decodeHtmlEntities(linkMatch[1]) : '';
      if (title && link) {
        items.push({ title, link, source });
      }
      if (items.length >= limit) break;
    }
    return items;
  } catch {
    return [];
  }
}

function formatPct(pct: number): string {
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function formatVolume(vol: number): string {
  if (!vol) return 'Active';
  if (vol >= 1e9) return `${(vol / 1e9).toFixed(2)}B shs`;
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(1)}M shs`;
  return `${vol.toLocaleString()} shs`;
}

function sanitizeForFlite(text: string): string {
  return text
    .replace(/\+/g, 'up ')
    .replace(/%/g, ' percent')
    .replace(/&/g, ' and ')
    .replace(/[^a-zA-Z0-9.,!?;:'"()\s$-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function generateLocalFliteWav(text: string, voiceName: string): Promise<Buffer> {
  const fliteVoice =
    voiceName === 'Kore' || voiceName === 'Zephyr'
      ? 'slt'
      : voiceName === 'Puck'
      ? 'awb'
      : 'rms';

  const cleanText = sanitizeForFlite(text).replace(/'/g, '').replace(/:/g, ',');
  const tmpWav = path.join(os.tmpdir(), `flite-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);

  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `flite=text='${cleanText}':voice=${fliteVoice}`,
      '-ar',
      '44100',
      '-ac',
      '2',
      tmpWav,
    ]);
    return fs.readFileSync(tmpWav);
  } finally {
    if (fs.existsSync(tmpWav)) {
      fs.unlinkSync(tmpWav);
    }
  }
}

export async function generateEdgeNeuralWav(
  text: string,
  voiceName: string,
  videoFormat: '9:16' | '16:9' = '9:16'
): Promise<Buffer> {
  const edgeVoice = EDGE_VOICE_MAP[voiceName] || EDGE_VOICE_MAP.Charon;
  const speechText = text
    .replace(/&/g, ' and ')
    .replace(/[<>"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rate = videoFormat === '9:16' ? '+6%' : '+2%';
  let mp3Buffer = Buffer.alloc(0);
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const tts = new MsEdgeTTS();
    try {
      await tts.setMetadata(edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(speechText, { rate });
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      mp3Buffer = Buffer.concat(chunks);
      if (mp3Buffer.length >= 512) {
        lastErr = null;
        break;
      }
      lastErr = new Error('Edge Neural TTS returned an empty audio stream.');
    } catch (err) {
      lastErr = err;
    } finally {
      try {
        tts.close();
      } catch {
        // ignore close error
      }
    }
  }

  if (lastErr || mp3Buffer.length < 512) {
    throw lastErr instanceof Error ? lastErr : new Error('Edge Neural TTS synthesis failed.');
  }

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const tmpMp3 = path.join(os.tmpdir(), `edge-tts-${stamp}.mp3`);
  const tmpWav = path.join(os.tmpdir(), `edge-tts-${stamp}.wav`);

  try {
    fs.writeFileSync(tmpMp3, mp3Buffer);
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      tmpMp3,
      '-af',
      'highpass=f=75,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=120,loudnorm=I=-16:TP=-1.5:LRA=11',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-c:a',
      'pcm_s16le',
      tmpWav,
    ]);
    return fs.readFileSync(tmpWav);
  } finally {
    if (fs.existsSync(tmpMp3)) fs.unlinkSync(tmpMp3);
    if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
  }
}

export async function generateFreeVoiceoverWav(
  text: string,
  voiceName: string,
  videoFormat: '9:16' | '16:9' = '9:16'
): Promise<Buffer> {
  try {
    return await generateEdgeNeuralWav(text, voiceName, videoFormat);
  } catch (err) {
    console.warn('[ASET Free Voice] Edge Neural TTS unavailable, falling back to local Flite TTS:', err);
    return generateLocalFliteWav(text, voiceName);
  }
}

function cleanShortHeadline(raw: string, fallback: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > 92 ? `${cleaned.slice(0, 89).trim()}...` : cleaned;
}

export async function fetchFreeDailyStoryboard(settings: AutomationSettings): Promise<DailyStoryboard> {
  const todayStr = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: settings.timezone || 'America/New_York',
  });

  // 1. Fetch major US indices + watchlist quotes in parallel (100% free Yahoo Finance chart feed)
  const [sp500, nasdaq, dow, ...stockResults] = await Promise.all([
    fetchYahooQuote('^GSPC', 'S&P 500'),
    fetchYahooQuote('^IXIC', 'NASDAQ'),
    fetchYahooQuote('^DJI', 'Dow Jones'),
    ...WATCHLIST.map((w) => fetchYahooQuote(w.ticker, w.name)),
  ]);

  const validStocks = stockResults
    .filter((q): q is QuoteResult => q !== null)
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));

  if (validStocks.length < 2) {
    throw new Error('Unable to fetch live market quotes from public market feeds.');
  }

  const top1 = validStocks[0];
  const top2 = validStocks[1];

  // 2. Fetch real news headlines for Top 2 tickers + general market headlines
  const [news1, news2, marketNews] = await Promise.all([
    fetchRssHeadlines(
      `https://news.google.com/rss/search?q=${encodeURIComponent(top1.ticker + ' stock')}+when:4d&hl=en-US&gl=US&ceid=US:en`,
      4
    ),
    fetchRssHeadlines(
      `https://news.google.com/rss/search?q=${encodeURIComponent(top2.ticker + ' stock')}+when:4d&hl=en-US&gl=US&ceid=US:en`,
      4
    ),
    fetchRssHeadlines(
      'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en',
      4
    ),
  ]);

  const pulseParts: string[] = [];
  if (sp500) pulseParts.push(`S&P 500 ${formatPct(sp500.changePct)}`);
  if (nasdaq) pulseParts.push(`NASDAQ ${formatPct(nasdaq.changePct)}`);
  if (dow) pulseParts.push(`DOW ${formatPct(dow.changePct)}`);
  const marketPulse = pulseParts.join(' · ') || 'US Equities Daily Recap';

  const buildStory = (rank: number, q: QuoteResult, news: NewsHeadline[]): StorySegment => {
    const pctStr = formatPct(q.changePct);
    const isPositive = q.changePct >= 0;
    const actionVerb = isPositive ? 'surged' : 'slid';
    const spokeMove = `${isPositive ? 'up' : 'down'} ${Math.abs(q.changePct).toFixed(1)} percent`;
    const primaryHeadline = cleanShortHeadline(
      news[0]?.title || '',
      `${q.name} (${q.ticker}) ${actionVerb} ${pctStr} to $${q.price.toFixed(2)}`
    );

    const bullets = [
      `Closed at $${q.price.toFixed(2)}, ${pctStr} from prior close of $${q.prevClose.toFixed(2)}.`,
      cleanShortHeadline(
        news[1]?.title || '',
        `Volume hit ${formatVolume(q.volume)} as momentum traders piled in.`
      ),
      cleanShortHeadline(
        news[2]?.title || '',
        `7-day range moved between $${Math.min(...q.chartPoints).toFixed(2)} and $${Math.max(...q.chartPoints).toFixed(2)}.`
      ),
    ];

    const opener = rank === 1 ? 'First up,' : 'Next at number two,';
    const narration = `${opener} ${q.name}, ticker ${q.ticker}, ${actionVerb} ${spokeMove} to $${q.price.toFixed(2)}. ${primaryHeadline}. Trading volume topped ${formatVolume(q.volume).replace(' shs', ' shares')}.`;

    return {
      rank,
      ticker: q.ticker,
      companyName: q.name,
      priceChangePct: pctStr,
      isPositive,
      metricLabel: 'Last Close',
      metricValue: `$${q.price.toFixed(2)}`,
      headline: primaryHeadline,
      summaryPoints: bullets,
      chartPoints: q.chartPoints,
      narration,
    };
  };

  const story1 = buildStory(1, top1, news1);
  const story2 = buildStory(2, top2, news2);

  const sources = [...news1.slice(0, 2), ...news2.slice(0, 2), ...marketNews.slice(0, 2)]
    .filter((n) => n.link)
    .map((n) => ({ title: `${n.source}: ${n.title}`, uri: n.link }));

  const isShort = settings.videoFormat === '9:16';
  const youtubeTitle = `${top1.ticker} (${story1.priceChangePct}) & ${top2.ticker} (${story2.priceChangePct}) — Top 2 Stocks ${todayStr}${isShort ? ' #Shorts' : ''}`.slice(
    0,
    100
  );

  const youtubeDescription = [
    `Daily Top 2 Stock Market Stories for ${todayStr}`,
    `Market Pulse: ${marketPulse}`,
    '',
    `1. ${top1.name} (${top1.ticker}): ${story1.priceChangePct} — ${story1.headline}`,
    `2. ${top2.name} (${top2.ticker}): ${story2.priceChangePct} — ${story2.headline}`,
    '',
    'Sources:',
    ...sources.slice(0, 5).map((s) => `- ${s.title}: ${s.uri}`),
    '',
    'Automated market summary for informational purposes only. Not financial advice.',
  ].join('\n');

  const spNote = sp500
    ? `The S and P 500 moved ${sp500.changePct >= 0 ? 'up' : 'down'} ${Math.abs(sp500.changePct).toFixed(1)} percent.`
    : '';

  return {
    marketDate: todayStr,
    marketPulse,
    youtubeTitle,
    youtubeDescription,
    youtubeTags: [
      'stock market',
      'stocks today',
      top1.ticker,
      top2.ticker,
      'investing',
      'market news',
      ...(isShort ? ['Shorts'] : []),
    ],
    sources,
    intro: {
      headline: 'Top 2 Market Movers',
      subheadline: marketPulse,
      narration: `Wall Street had two massive movers today. ${spNote} Here are the top two stocks driving the market.`,
    },
    story1,
    story2,
    outro: {
      headline: `${top1.ticker} & ${top2.ticker} Recap`,
      narration: `That is your sixty-second market edge on ${top1.ticker} and ${top2.ticker}. Follow and subscribe for tomorrow's closing bell breakdown.`,
    },
  };
}
