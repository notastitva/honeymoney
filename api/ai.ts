import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const MODEL_NAME = (process.env.GEMINI_MODEL || 'gemini-4-hydrogen').trim();
const TRANSCRIBE_MODEL = (process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe').trim();
const ALLOWED_MODES = new Set(['expense', 'concierge', 'recap', 'transcribe', 'wallet_scan']);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_WALLET_DOC_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const ALLOWED_AUDIO_MIME_TYPES = new Set(['audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg']);
const ALLOWED_WALLET_KEYS = new Set([
  'pnr_del_gox',
  'pnr_gox_agx',
  'pnr_return',
  'permit_number',
  'goa_stay',
  'boat_coord',
  'agatti_port',
  'fly91_desk',
]);
const ALLOWED_MASTER_CHECK_IDS = new Set(['mc_1', 'mc_2', 'mc_3', 'mc_4', 'mc_5']);
const ALLOWED_PAY_MODES = new Set(['prepaid', 'goa_upi', 'island_cash']);
const ALLOWED_SLOTS = new Set(['Morning', 'Afternoon', 'Evening', 'Night']);
const ALLOWED_TAGS = new Set(['cafes', 'sunset', 'nightlife', 'scuba', 'bioluminescence']);
const MAX_IMAGE_BASE64_CHARS = 3_600_000;
const MAX_AUDIO_BASE64_CHARS = 2_800_000;
const MAX_REQUEST_BODY_BYTES = 5 * 1024 * 1024;

/* Best-effort per-IP rate limiter (20 AI requests / minute) shared by Express & warm serverless instances */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 20;
const ipHits = new Map<string, number[]>();

export function isAiRateLimited(ip: string): boolean {
  const now = Date.now();
  const prev = (ipHits.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX_REQUESTS) {
    ipHits.set(ip, prev);
    return true;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  if (ipHits.size > 500) {
    for (const [key, list] of ipHits.entries()) {
      if (!list.length || now - list[list.length - 1] >= RATE_WINDOW_MS) {
        ipHits.delete(key);
      }
    }
  }
  return false;
}

export function isOriginAllowed(headers?: Record<string, string | string[] | undefined>): boolean {
  if (!headers) return true;
  const fetchSiteRaw = headers['sec-fetch-site'];
  const fetchSite = Array.isArray(fetchSiteRaw) ? fetchSiteRaw[0] : fetchSiteRaw;
  if (typeof fetchSite === 'string' && fetchSite.toLowerCase() === 'cross-site') {
    return false;
  }
  const allowlistRaw = (process.env.ALLOWED_ORIGINS || '').trim();
  if (!allowlistRaw) return true;
  const originRaw = headers['origin'];
  const origin = (Array.isArray(originRaw) ? originRaw[0] : originRaw || '').trim();
  if (!origin) return true;
  const allowed = allowlistRaw.split(',').map((o) => o.trim()).filter(Boolean);
  return allowed.includes(origin);
}

function getHeaderIp(headers?: Record<string, string | string[] | undefined>): string {
  if (!headers) return 'unknown';
  const fwd = headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0]?.trim();
  if (first) return first;
  const realIp = headers['x-real-ip'];
  const cleanReal = (Array.isArray(realIp) ? realIp[0] : realIp || '').trim();
  return cleanReal || 'unknown';
}

export interface AiHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

interface VercelLikeRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  [Symbol.asyncIterator]?: () => AsyncIterator<Uint8Array | string>;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  const userAgent = (process.env.GEMINI_USER_AGENT || '').trim();
  return new GoogleGenAI({
    apiKey,
    ...(userAgent ? { httpOptions: { headers: { 'User-Agent': userAgent } } } : {}),
  });
}

function clampText(val: unknown, maxLen: number): string {
  return String(val == null ? '' : val).trim().slice(0, maxLen);
}

function safeInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeParseJson(rawText: string | undefined): Record<string, unknown> {
  const trimmed = String(rawText || '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(trimmed || '{}');
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return {};
}

function stripSensitiveContext(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const safe: Record<string, unknown> = {};
  const allowedKeys = [
    'activeDay',
    'todayPhase',
    'atollTier',
    'budgetCap',
    'estimatedTotal',
    'actualLogged',
    'projectedTotal',
    'remainingBuffer',
    'islandCashNeeded',
    'goaWeather',
    'agattiWeather',
    'completedStops',
    'remainingStops',
    'notes',
    'customStops',
    'packingSummary',
  ];
  for (const key of allowedKeys) {
    if (obj[key] !== undefined) {
      safe[key] = obj[key];
    }
  }
  return safe;
}

async function generateWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status === 500 || status === 503) {
      await new Promise((r) => setTimeout(r, 700));
      return await fn();
    }
    throw err;
  }
}

function formatGeminiError(err: unknown): AiHandlerResult {
  const rawMsg = err instanceof Error ? err.message : String(err || 'Unknown error');
  const status = (err as { status?: number })?.status || 0;

  if (status === 403 || status === 400 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMsg)) {
    return {
      status: 403,
      body: {
        error: 'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets (or your Vercel Environment Variables).',
      },
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate/i.test(rawMsg)) {
    return {
      status: 429,
      body: {
        error: 'Free-tier Gemini quota reached for now. Please wait a minute and try again.',
      },
    };
  }
  if (status === 404 || /NOT_FOUND/i.test(rawMsg)) {
    return {
      status: 404,
      body: {
        error: 'Requested Gemini model is temporarily unavailable. Please try again shortly.',
      },
    };
  }
  return {
    status: 502,
    body: {
      error: 'Could not reach Trip Assistant right now. Please check your connection and try again.',
    },
  };
}

export async function handleAiRequest(payload: unknown): Promise<AiHandlerResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { status: 400, body: { error: 'Invalid request payload.' } };
  }

  const reqObj = payload as Record<string, unknown>;
  const mode = clampText(reqObj.mode, 24);
  if (!ALLOWED_MODES.has(mode)) {
    return { status: 400, body: { error: 'Unsupported Trip Assistant mode.' } };
  }

  const ai = createGeminiClient();
  if (!ai) {
    return {
      status: 503,
      body: {
        error: 'Trip Assistant is not configured yet. Add GEMINI_API_KEY in Settings > Secrets or your Vercel Environment Variables.',
      },
    };
  }

  try {
    if (mode === 'expense') {
      return await runExpenseLogger(ai, reqObj);
    }
    if (mode === 'concierge') {
      return await runConcierge(ai, reqObj);
    }
    if (mode === 'transcribe') {
      return await runTranscribe(ai, reqObj);
    }
    if (mode === 'wallet_scan') {
      return await runWalletScan(ai, reqObj);
    }
    return await runRecap(ai, reqObj);
  } catch (err) {
    return formatGeminiError(err);
  }
}

async function runTranscribe(ai: GoogleGenAI, reqObj: Record<string, unknown>): Promise<AiHandlerResult> {
  const rawAudio = reqObj.audio as { mimeType?: unknown; data?: unknown } | undefined;
  if (!rawAudio || typeof rawAudio !== 'object') {
    return { status: 400, body: { error: 'No audio recording was received. Please try speaking again.' } };
  }

  const rawMime = clampText(rawAudio.mimeType, 60).toLowerCase().split(';')[0].trim();
  const mimeType = rawMime === 'audio/x-m4a' ? 'audio/mp4' : rawMime;
  const base64Data = String(rawAudio.data || '').trim();

  if (!ALLOWED_AUDIO_MIME_TYPES.has(mimeType)) {
    return { status: 400, body: { error: 'Unsupported audio format. Please try typing or use Chrome/Safari microphone.' } };
  }
  if (!base64Data || base64Data.length > MAX_AUDIO_BASE64_CHARS || !/^[A-Za-z0-9+/=]+$/.test(base64Data)) {
    return { status: 400, body: { error: 'Voice clip is empty or too long (keep clips under 20 seconds).' } };
  }

  const response = await generateWithRetry(() =>
    ai.models.generateContent({
      model: TRANSCRIBE_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
          {
            text: 'Transcribe this short travel voice note (Goa or Lakshadweep expense or travel question) into clean plain text in English. Output only the spoken words without commentary.',
          },
        ],
      },
    })
  );

  const transcript = clampText(response.text || '', 500);
  if (!transcript) {
    return { status: 422, body: { error: 'Could not hear speech clearly. Please speak closer to the mic and try again.' } };
  }

  return {
    status: 200,
    body: { transcript },
  };
}

async function runExpenseLogger(ai: GoogleGenAI, reqObj: Record<string, unknown>): Promise<AiHandlerResult> {
  const note = clampText(reqObj.note, 600);
  const rawImage = reqObj.image as { mimeType?: unknown; data?: unknown } | undefined;
  let imagePart: { inlineData: { mimeType: string; data: string } } | null = null;

  if (rawImage && typeof rawImage === 'object') {
    const mimeType = clampText(rawImage.mimeType, 40).toLowerCase();
    const base64Data = String(rawImage.data || '').trim();
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return { status: 400, body: { error: 'Please upload a JPG, PNG, or WebP receipt photo.' } };
    }
    if (!base64Data || base64Data.length > MAX_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/=]+$/.test(base64Data)) {
      return { status: 400, body: { error: 'Receipt image is invalid or too large. Please try a smaller photo.' } };
    }
    imagePart = {
      inlineData: {
        mimeType,
        data: base64Data,
      },
    };
  }

  if (!note && !imagePart) {
    return { status: 400, body: { error: 'Type an expense note or attach a receipt photo first.' } };
  }

  const rawCatalog = Array.isArray(reqObj.catalog) ? reqObj.catalog.slice(0, 80) : [];
  const catalog = rawCatalog
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: clampText(item.id, 40),
      day: safeInt(item.day, 0, 8, 1),
      title: clampText(item.title, 120),
      est: safeInt(item.est, 0, 1000000, 0),
    }))
    .filter((item) => Boolean(item.id && item.title));

  const validIds = new Set(catalog.map((c) => c.id));
  const activeDay = safeInt(reqObj.activeDay, 1, 8, 1);

  const promptText =
    'Extract one trip expense in Indian Rupees (INR) for Astitva & Irya\'s March 6–13, 2027 North Goa (Days 1–3) & Lakshadweep (Days 4–8) honeymoon.\n' +
    'Current active day: Day ' + activeDay + '.\n' +
    'User note: ' + (note || '(Receipt photo attached with no text note)') + '\n' +
    'Existing itinerary stops & fixed stays catalog (use exact id in matchedItemId ONLY if clearly the same place/expense; otherwise return empty string ""):\n' +
    JSON.stringify(catalog) + '\n\n' +
    'Payment mode rules: "prepaid" for flights/hotels/permits/online bookings, "goa_upi" for Goa cafes/restaurants/taxis/UPI/card, "island_cash" for Agatti/Bangaram/Thinnakara island boats/scuba/tips/cash.\n' +
    'Return clean JSON matching the schema. Round amount to nearest whole rupee integer.';

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (imagePart) parts.push(imagePart);
  parts.push({ text: promptText });

  const response = await generateWithRetry(() =>
    ai.models.generateContent({
      model: MODEL_NAME,
      contents: { parts },
      config: {
        systemInstruction:
          'You are an accurate receipt and travel expense parser for an Indian honeymoon budget tracker. Extract the total grand amount in INR, best payment mode, and match to an existing stop ID when confident. Be concise and factual.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            amount: { type: Type.INTEGER, description: 'Total expense amount in INR (whole number >= 0).' },
            paymentMode: { type: Type.STRING, description: 'One of prepaid, goa_upi, island_cash.' },
            matchedItemId: { type: Type.STRING, description: 'Exact catalog id if matched, else empty string.' },
            suggestedDay: { type: Type.INTEGER, description: 'Best day number 1 to 8.' },
            title: { type: Type.STRING, description: 'Clean short vendor or expense title (max 80 chars).' },
            slot: { type: Type.STRING, description: 'One of Morning, Afternoon, Evening, Night.' },
            tag: { type: Type.STRING, description: 'One of cafes, sunset, nightlife, scuba, bioluminescence.' },
            note: { type: Type.STRING, description: 'Optional brief bill detail or items ordered (max 180 chars).' },
            confidenceNote: { type: Type.STRING, description: 'One short sentence explaining what was read.' },
          },
          required: ['amount', 'paymentMode', 'matchedItemId', 'suggestedDay', 'title', 'slot', 'tag', 'note', 'confidenceNote'],
        },
      },
    })
  );

  const parsed = safeParseJson(response.text);
  const matchedRaw = clampText(parsed.matchedItemId, 40);
  const paymentRaw = clampText(parsed.paymentMode, 20);
  const slotRaw = clampText(parsed.slot, 20);
  const tagRaw = clampText(parsed.tag, 24);
  const suggestedDay = safeInt(parsed.suggestedDay, 1, 8, activeDay);

  return {
    status: 200,
    body: {
      expense: {
        amount: safeInt(parsed.amount, 0, 1000000, 0),
        paymentMode: ALLOWED_PAY_MODES.has(paymentRaw) ? paymentRaw : (suggestedDay >= 4 ? 'island_cash' : 'goa_upi'),
        matchedItemId: validIds.has(matchedRaw) ? matchedRaw : '',
        suggestedDay,
        title: clampText(parsed.title, 100) || 'Honeymoon Expense',
        slot: ALLOWED_SLOTS.has(slotRaw) ? slotRaw : 'Afternoon',
        tag: ALLOWED_TAGS.has(tagRaw) ? tagRaw : 'cafes',
        note: clampText(parsed.note, 200),
        confidenceNote: clampText(parsed.confidenceNote, 180) || 'Extracted from your input.',
      },
    },
  };
}

async function runConcierge(ai: GoogleGenAI, reqObj: Record<string, unknown>): Promise<AiHandlerResult> {
  const question = clampText(reqObj.question, 600);
  if (!question) {
    return { status: 400, body: { error: 'Please ask a question or pick one of the starter prompts.' } };
  }

  const tripContext = stripSensitiveContext(reqObj.tripContext);
  const contextJson = JSON.stringify(tripContext).slice(0, 14000);

  const response = await generateWithRetry(() =>
    ai.models.generateContent({
      model: MODEL_NAME,
      contents:
        'Trip Snapshot (March 6–13, 2027 · North Goa Days 1–3, Agatti/Bangaram/Thinnakara Lakshadweep Days 4–8):\n' +
        contextJson +
        '\n\nQuestion from Astitva & Irya:\n' +
        question,
      config: {
        systemInstruction:
          'You are a warm, practical travel concierge for Astitva & Irya\'s 8-day North Goa & Lakshadweep honeymoon. Respect real operational constraints: FLY91 ATR-72 baggage limit (15kg check-in + 7kg cabin), Agatti is a dry island while Bangaram has the only licensed bar, Padaria Prazeres is closed Mondays, Goa casinos require original physical ID and closed shoes, and Agatti ATMs are scarce so Island Cash planning matters. Give concise, plain-text advice (under 180 words, short paragraphs or simple hyphen bullets, no markdown asterisks). Only include 0 to 3 concrete backup/bonus stop suggestions when relevant to the user\'s question.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: { type: Type.STRING, description: 'Clear plain-text practical answer grounded in the trip snapshot.' },
            suggestions: {
              type: Type.ARRAY,
              description: 'Optional 0-3 actionable stops the couple can add directly to a day.',
              items: {
                type: Type.OBJECT,
                properties: {
                  day: { type: Type.INTEGER, description: 'Day number 1 to 8.' },
                  slot: { type: Type.STRING, description: 'Morning, Afternoon, Evening, or Night.' },
                  time: { type: Type.STRING, description: 'Short time window e.g. 16:00 – 18:00.' },
                  title: { type: Type.STRING, description: 'Place or activity name.' },
                  tag: { type: Type.STRING, description: 'cafes, sunset, nightlife, scuba, or bioluminescence.' },
                  est: { type: Type.INTEGER, description: 'Estimated cost in INR for 2 people.' },
                  mapQuery: { type: Type.STRING, description: 'Google Maps search query.' },
                  highlights: { type: Type.STRING, description: 'Comma-separated 2 short highlights.' },
                  reason: { type: Type.STRING, description: '1 short sentence why this fits.' },
                },
                required: ['day', 'slot', 'time', 'title', 'tag', 'est', 'mapQuery', 'highlights', 'reason'],
              },
            },
          },
          required: ['answer', 'suggestions'],
        },
      },
    })
  );

  const parsed = safeParseJson(response.text);
  const rawSuggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 3) : [];
  const suggestions = rawSuggestions
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s) => {
      const day = safeInt(s.day, 1, 8, 1);
      const slot = clampText(s.slot, 20);
      const tag = clampText(s.tag, 24);
      return {
        day,
        slot: ALLOWED_SLOTS.has(slot) ? slot : 'Afternoon',
        time: clampText(s.time, 32) || 'Flexible',
        title: clampText(s.title, 100),
        tag: ALLOWED_TAGS.has(tag) ? tag : 'cafes',
        est: safeInt(s.est, 0, 200000, 0),
        mapQuery: clampText(s.mapQuery, 120),
        highlights: clampText(s.highlights, 160) || 'Recommended backup stop',
        reason: clampText(s.reason, 180),
      };
    })
    .filter((s) => Boolean(s.title));

  return {
    status: 200,
    body: {
      answer: clampText(parsed.answer, 2400) || 'Here are my suggestions based on your trip plan.',
      suggestions,
    },
  };
}

async function runRecap(ai: GoogleGenAI, reqObj: Record<string, unknown>): Promise<AiHandlerResult> {
  const style = reqObj.style === 'whatsapp' ? 'whatsapp' : 'journal';
  const scopeRaw = clampText(reqObj.scope, 20);
  const scope = scopeRaw === 'goa' || scopeRaw === 'lakshadweep' ? scopeRaw : 'all';
  const tripContext = stripSensitiveContext(reqObj.tripContext);
  const contextJson = JSON.stringify(tripContext).slice(0, 14000);

  const styleGuide =
    style === 'whatsapp'
      ? 'Write a warm, lively, short WhatsApp update (90 to 140 words) from Astitva & Irya to family and close friends. Keep it clean, natural, and ready to paste without markdown asterisks or heavy emoji spam (at most 2-3 tasteful emojis).'
      : 'Write a tender, vivid keepsake honeymoon journal entry (170 to 250 words) in warm editorial prose capturing the places visited, personal notes, and sensory highlights of Goa and/or Lakshadweep. No markdown asterisks.';

  const scopeLabel =
    scope === 'goa'
      ? 'North Goa leg (Days 1–3)'
      : scope === 'lakshadweep'
        ? 'Lakshadweep islands leg (Days 4–8)'
        : 'Full honeymoon journey (Days 1–8)';

  const response = await generateWithRetry(() =>
    ai.models.generateContent({
      model: MODEL_NAME,
      contents:
        'Scope: ' + scopeLabel + '\n' +
        'Trip memories, completed stops, and personal notes:\n' +
        contextJson +
        '\n\nIf few or zero stops are checked off yet, write an excited pre-trip honeymoon preview grounded in their itinerary highlights and any saved notes.',
      config: {
        systemInstruction:
          'You are writing a personal honeymoon memory keepsake for Astitva & Irya. ' + styleGuide + ' Stay faithful strictly to places and notes present in the snapshot.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING, description: 'Short evocative title (max 80 chars).' },
            body: { type: Type.STRING, description: 'Plain-text recap ready to read or copy.' },
          },
          required: ['headline', 'body'],
        },
      },
    })
  );

  const parsed = safeParseJson(response.text);
  return {
    status: 200,
    body: {
      recap: {
        style,
        scope,
        headline: clampText(parsed.headline, 100) || 'Goa & Lakshadweep Honeymoon Notes',
        body: clampText(parsed.body, 3000) || '',
      },
    },
  };
}

async function runWalletScan(ai: GoogleGenAI, reqObj: Record<string, unknown>): Promise<AiHandlerResult> {
  const pastedText = clampText(reqObj.text, 2500);
  const rawDoc = reqObj.document as { mimeType?: unknown; data?: unknown } | undefined;
  let docPart: { inlineData: { mimeType: string; data: string } } | null = null;

  if (rawDoc && typeof rawDoc === 'object') {
    const mimeType = clampText(rawDoc.mimeType, 60).toLowerCase();
    const base64Data = String(rawDoc.data || '').trim();
    if (!ALLOWED_WALLET_DOC_MIME_TYPES.has(mimeType)) {
      return { status: 400, body: { error: 'Please upload a JPG, PNG, WebP image, or a PDF ticket/permit.' } };
    }
    if (!base64Data || base64Data.length > MAX_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/=]+$/.test(base64Data)) {
      return { status: 400, body: { error: 'Document is invalid or too large (keep PDFs under 2.5 MB or upload a screenshot).' } };
    }
    docPart = {
      inlineData: {
        mimeType,
        data: base64Data,
      },
    };
  }

  if (!pastedText && !docPart) {
    return { status: 400, body: { error: 'Attach a ticket/permit photo or PDF, or paste a booking confirmation first.' } };
  }

  const rawCurrent = reqObj.currentWallet;
  const currentWallet: Record<string, string> = {};
  if (rawCurrent && typeof rawCurrent === 'object' && !Array.isArray(rawCurrent)) {
    const curObj = rawCurrent as Record<string, unknown>;
    for (const key of ALLOWED_WALLET_KEYS) {
      const val = clampText(curObj[key], 180);
      if (val) currentWallet[key] = val;
    }
  }

  const promptText =
    'Extract booking, flight, hotel, permit, and coordinator contact details for Astitva & Irya\'s March 6–13, 2027 honeymoon (North Goa Days 1–3, Agatti/Bangaram/Thinnakara Lakshadweep Days 4–8).\n\n' +
    'Target Booking Wallet keys (ONLY emit keys clearly found in the attached document or pasted text; NEVER guess or invent values):\n' +
    '- pnr_del_gox: Outbound Delhi (DEL) to Goa Mopa (GOX) flight PNR & flight number (Mar 6, e.g. IndiGo 6E / Air India Express IX).\n' +
    '- pnr_gox_agx: Outbound Goa Mopa (GOX) to Agatti (AGX) FLY91 IC 1702 PNR (Mar 9).\n' +
    '- pnr_return: Return flights AGX -> GOX (FLY91 IC 1703) and/or GOX -> DEL (IndiGo 6E 2413) on Mar 13. If currentWallet already has one return leg PNR and this document has the other return leg, merge both cleanly like "IC 1703: XXX / 6E 2413: YYY" so nothing is lost.\n' +
    '- permit_number: Lakshadweep Entry Permit number/ID (include listed islands briefly if helpful).\n' +
    '- goa_stay: North Goa hotel/villa/boutique stay name, area/address, and booking ref if shown.\n' +
    '- boat_coord: Agatti / Bangaram speedboat coordinator or resort transfer contact name + phone number.\n' +
    '- agatti_port: Agatti Port Control or Agatti/Bangaram resort emergency phone number.\n' +
    '- fly91_desk: FLY91 airline customer desk / Agatti or Mopa station phone number.\n\n' +
    'Optional Pre-Trip Master Checklist ID (return "" if not clearly confirmed by this document):\n' +
    '- mc_1: Book 2N Bangaram/Thinnakara via SPORTS\n' +
    '- mc_2: Book 2N Agatti full-board + scuba slot\n' +
    '- mc_3: Book 3N North Goa stay in Assagao/Vagator\n' +
    '- mc_4: Book DEL -> GOX -> AGX -> DEL flights\n' +
    '- mc_5: Apply for Lakshadweep Entry Permit listing Agatti, Bangaram & Thinnakara\n\n' +
    'Current saved wallet values (for safe merging only): ' + JSON.stringify(currentWallet) + '\n' +
    'Pasted confirmation text: ' + (pastedText || '(None — read from attached document)');

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (docPart) parts.push(docPart);
  parts.push({ text: promptText });

  const response = await generateWithRetry(() =>
    ai.models.generateContent({
      model: MODEL_NAME,
      contents: { parts },
      config: {
        systemInstruction:
          'You are an exact, zero-hallucination travel document extractor for an Indian honeymoon Booking Wallet. Read flight e-tickets, hotel vouchers, Lakshadweep permits, and WhatsApp/SMS booking messages with high precision. Format phone numbers cleanly (e.g. +91 XXXXX XXXXX) and keep each extracted value concise and ready to copy at an airport desk. If scanning a Lakshadweep permit, note in documentCheck whether Agatti, Bangaram, and Thinnakara are all listed. Never fabricate missing PNRs or phone numbers.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            documentType: {
              type: Type.STRING,
              description: 'Short label like Flight E-Ticket, Lakshadweep Permit, Hotel Voucher, or Booking Message.',
            },
            summary: {
              type: Type.STRING,
              description: 'One short sentence explaining what was detected.',
            },
            documentCheck: {
              type: Type.STRING,
              description: 'Optional concise operational check (e.g. permit island coverage or baggage/check-in reminder), or empty string.',
            },
            suggestedMasterCheckId: {
              type: Type.STRING,
              description: 'One of mc_1, mc_2, mc_3, mc_4, mc_5 if clearly booked/confirmed, else empty string.',
            },
            fields: {
              type: Type.ARRAY,
              description: 'Zero or more extracted Booking Wallet updates.',
              items: {
                type: Type.OBJECT,
                properties: {
                  key: {
                    type: Type.STRING,
                    description: 'Exact wallet key from the allowed list.',
                  },
                  value: {
                    type: Type.STRING,
                    description: 'Clean extracted value ready to store in the wallet input (max 160 chars).',
                  },
                  note: {
                    type: Type.STRING,
                    description: 'Brief detail such as flight time, check-in date, or airline name (max 100 chars).',
                  },
                },
                required: ['key', 'value', 'note'],
              },
            },
          },
          required: ['documentType', 'summary', 'documentCheck', 'suggestedMasterCheckId', 'fields'],
        },
      },
    })
  );

  const parsed = safeParseJson(response.text);
  const rawFields = Array.isArray(parsed.fields) ? parsed.fields.slice(0, 8) : [];
  const seenKeys = new Set<string>();
  const fields: Array<{ key: string; value: string; note: string }> = [];

  for (const item of rawFields) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const key = clampText(obj.key, 32);
    const value = clampText(obj.value, 180);
    const note = clampText(obj.note, 120);
    if (!ALLOWED_WALLET_KEYS.has(key) || !value || seenKeys.has(key)) continue;
    seenKeys.add(key);
    fields.push({ key, value, note });
  }

  const checkIdRaw = clampText(parsed.suggestedMasterCheckId, 16);

  return {
    status: 200,
    body: {
      scan: {
        documentType: clampText(parsed.documentType, 60) || 'Booking Document',
        summary: clampText(parsed.summary, 220) || (fields.length ? 'Extracted booking details ready to review.' : 'No matching wallet fields were detected in this document.'),
        documentCheck: clampText(parsed.documentCheck, 240),
        suggestedMasterCheckId: ALLOWED_MASTER_CHECK_IDS.has(checkIdRaw) ? checkIdRaw : '',
        fields,
      },
    },
  };
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds maximum allowed size (5 MB).');
    this.name = 'PayloadTooLargeError';
  }
}

async function readRequestBody(req: VercelLikeRequest): Promise<unknown> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_REQUEST_BODY_BYTES) {
        throw new PayloadTooLargeError();
      }
      return JSON.parse(req.body);
    }
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(req.body)) {
      if (req.body.byteLength > MAX_REQUEST_BODY_BYTES) {
        throw new PayloadTooLargeError();
      }
      return JSON.parse(req.body.toString('utf8'));
    }
    return req.body;
  }

  if (typeof req[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of req as AsyncIterable<Uint8Array | string>) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_REQUEST_BODY_BYTES) {
        throw new PayloadTooLargeError();
      }
      chunks.push(buf);
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    return raw ? JSON.parse(raw) : {};
  }

  return {};
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  if (!isOriginAllowed(req.headers)) {
    res.status(403).json({ error: 'Cross-site requests to Trip Assistant are not allowed.' });
    return;
  }

  const clientIp = getHeaderIp(req.headers) || String(req.socket?.remoteAddress || 'unknown');
  if (isAiRateLimited(clientIp)) {
    res.status(429).json({ error: 'Too many requests in a minute — please pause briefly and try again.' });
    return;
  }

  try {
    let body: unknown;
    try {
      body = await readRequestBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        res.status(413).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Malformed JSON body.' });
      return;
    }

    const result = await handleAiRequest(body);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('Unhandled /api/ai error:', err);
    res.status(502).json({
      error: 'Trip Assistant encountered a temporary server error. Please try again in a moment.',
    });
  }
}
