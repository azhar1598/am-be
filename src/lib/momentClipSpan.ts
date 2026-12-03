import {
  fetchYouTubeCaptionTranscript,
  type TranscriptCue,
} from "./youtubeCaptions.js";

const PAD_BEFORE_SEC = 1.25;
const PAD_AFTER_SEC = 0.85;
const MIN_CLIP_SEC = 15;
const MAX_CLIP_SEC = 90;
const TRAILING_CONTEXT_CUES = 2;
const FALLBACK_CLIP_SEC = 28;
/** Max cues to scan forward while still looking for the verified quote. */
const MAX_QUOTE_SEARCH_CUES = 120;

function normText(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

function findStartCueIndex(
  cues: TranscriptCue[],
  timestampSeconds: number,
): number {
  let best = 0;
  let delta = Infinity;
  for (let i = 0; i < cues.length; i++) {
    const d = Math.abs(cues[i].timestampSeconds - timestampSeconds);
    if (d < delta) {
      delta = d;
      best = i;
    }
  }
  return best;
}

function cueEndEstimate(cues: TranscriptCue[], index: number): number {
  if (index + 1 < cues.length) {
    return cues[index + 1].timestampSeconds;
  }
  const words = cues[index].text.split(/\s+/).filter(Boolean).length;
  return cues[index].timestampSeconds + Math.min(8, Math.max(2.5, words * 0.4));
}

function quoteFullyInTranscript(accumulated: string, quote: string): boolean {
  const acc = normText(accumulated);
  const q = normText(quote);
  if (!q) return false;
  return acc.includes(q);
}

/** Looser match when captions shorten or rephrase slightly. */
function quoteMostlyInTranscript(accumulated: string, quote: string): boolean {
  if (quoteFullyInTranscript(accumulated, quote)) return true;
  const acc = normText(accumulated);
  const q = normText(quote);
  const probe = q.slice(
    0,
    Math.min(q.length, Math.max(48, Math.floor(q.length * 0.92))),
  );
  return probe.length >= 24 && acc.includes(probe);
}

function spanFromEndIdx(
  cues: TranscriptCue[],
  startIdx: number,
  endIdx: number,
  episodeCap: number,
): { startSeconds: number; endSeconds: number; durationSeconds: number } {
  const startSeconds = Math.max(0, cues[startIdx].timestampSeconds - PAD_BEFORE_SEC);
  let endSeconds = cueEndEstimate(cues, endIdx) + PAD_AFTER_SEC;
  endSeconds = Math.min(episodeCap, endSeconds);
  const durationSeconds = endSeconds - startSeconds;
  return { startSeconds, endSeconds, durationSeconds };
}

export type ClipSpan = {
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
};

export async function resolveNaturalClipSpan(input: {
  videoId: string;
  timestampSeconds: number;
  quoteText: string;
  episodeDurationSeconds?: number;
}): Promise<ClipSpan> {
  const episodeCap = input.episodeDurationSeconds ?? 86_400;
  const fallbackStart = Math.max(0, input.timestampSeconds - PAD_BEFORE_SEC);
  const fallback: ClipSpan = {
    startSeconds: fallbackStart,
    endSeconds: Math.min(episodeCap, fallbackStart + FALLBACK_CLIP_SEC),
    durationSeconds: Math.min(
      FALLBACK_CLIP_SEC,
      Math.min(episodeCap, fallbackStart + FALLBACK_CLIP_SEC) - fallbackStart,
    ),
  };
  if (fallback.durationSeconds < MIN_CLIP_SEC) {
    fallback.endSeconds = Math.min(episodeCap, fallbackStart + MIN_CLIP_SEC);
    fallback.durationSeconds = fallback.endSeconds - fallbackStart;
  }

  const transcript = await fetchYouTubeCaptionTranscript(input.videoId);
  if ("error" in transcript || transcript.cues.length < 2) {
    return fallback;
  }

  const cues = transcript.cues;
  const startIdx = findStartCueIndex(cues, input.timestampSeconds);
  const searchEnd = Math.min(cues.length, startIdx + MAX_QUOTE_SEARCH_CUES);

  let acc = "";
  let quoteEndIdx: number | null = null;

  for (let i = startIdx; i < searchEnd; i++) {
    acc += `${cues[i].text} `;
    if (quoteFullyInTranscript(acc, input.quoteText)) {
      quoteEndIdx = i;
      break;
    }
  }

  if (quoteEndIdx === null) {
    acc = "";
    for (let i = startIdx; i < searchEnd; i++) {
      acc += `${cues[i].text} `;
      if (quoteMostlyInTranscript(acc, input.quoteText)) {
        quoteEndIdx = i;
        break;
      }
    }
  }

  let endIdx: number;
  if (quoteEndIdx !== null) {
    endIdx = Math.min(cues.length - 1, quoteEndIdx + TRAILING_CONTEXT_CUES);
  } else {
    endIdx = Math.min(
      cues.length - 1,
      startIdx + Math.max(TRAILING_CONTEXT_CUES + 4, 12),
    );
  }

  let { startSeconds, endSeconds, durationSeconds } = spanFromEndIdx(
    cues,
    startIdx,
    endIdx,
    episodeCap,
  );

  // At least 15s, but only by finishing extra caption cues (never cut the quote short).
  while (durationSeconds < MIN_CLIP_SEC && endIdx < cues.length - 1) {
    endIdx += 1;
    ({ startSeconds, endSeconds, durationSeconds } = spanFromEndIdx(
      cues,
      startIdx,
      endIdx,
      episodeCap,
    ));
  }

  if (quoteEndIdx === null) {
    if (durationSeconds < MIN_CLIP_SEC) {
      endSeconds = Math.min(episodeCap, startSeconds + MIN_CLIP_SEC);
      durationSeconds = endSeconds - startSeconds;
    }
    if (durationSeconds > MAX_CLIP_SEC) {
      durationSeconds = MAX_CLIP_SEC;
      endSeconds = Math.min(episodeCap, startSeconds + MAX_CLIP_SEC);
    }
  }

  return {
    startSeconds,
    endSeconds,
    durationSeconds: Math.round(durationSeconds * 10) / 10,
  };
}