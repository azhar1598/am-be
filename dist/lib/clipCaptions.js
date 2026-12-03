import fs from "node:fs/promises";
import path from "node:path";
import { assPosTag, assScriptHeader, assStyleFor, normalizeCaptionStyle, playResForAspect, } from "./clipCaptionStyles.js";
import { fetchYouTubeCaptionTranscript, } from "./youtubeCaptions.js";
function cueEndSeconds(cues, index) {
    if (index + 1 < cues.length) {
        return cues[index + 1].timestampSeconds;
    }
    const words = cues[index].text.split(/\s+/).filter(Boolean).length;
    return (cues[index].timestampSeconds +
        Math.min(8, Math.max(2.5, words * 0.4)));
}
function toAssTime(seconds) {
    const clamped = Math.max(0, seconds);
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    const s = Math.floor(clamped % 60);
    const cs = Math.min(99, Math.floor((clamped % 1) * 100));
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}
function cleanCaptionLine(text) {
    return text
        .replace(/\s+/g, " ")
        .replace(/[\r\n]+/g, " ")
        .trim()
        .slice(0, 120);
}
function normText(s) {
    return s.replace(/\s+/g, " ").trim().toLowerCase();
}
function normWord(w) {
    return w.toLowerCase().replace(/[^\w']/g, "");
}
function escapeAssText(text) {
    return text
        .replace(/\\/g, "\\\\")
        .replace(/\{/g, "\\{")
        .replace(/\}/g, "\\}")
        .replace(/\n/g, "\\N");
}
function quoteKeywordSet(quote) {
    const set = new Set();
    for (const raw of normText(quote).split(/\s+/)) {
        const w = normWord(raw);
        if (w.length >= 3)
            set.add(w);
    }
    return set;
}
function wordMatchesQuote(word, keywords) {
    if (keywords.has(word))
        return true;
    for (const k of keywords) {
        if (word.length >= 4 && (word.includes(k) || k.includes(word)))
            return true;
    }
    return false;
}
function colorQuoteWordsInLine(line, quoteText, accentBgr) {
    const keywords = quoteKeywordSet(quoteText);
    if (keywords.size === 0)
        return escapeAssText(line);
    return line
        .split(/(\s+)/)
        .map((token) => {
        if (!token.trim())
            return token;
        const w = normWord(token);
        if (w.length >= 3 && wordMatchesQuote(w, keywords)) {
            return `{\\c${accentBgr}}${escapeAssText(token)}{\\r}`;
        }
        return escapeAssText(token);
    })
        .join("");
}
function karaokeLine(text, durationSec, quoteText, accentBgr) {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length === 0)
        return escapeAssText(text);
    const cs = Math.max(6, Math.floor((durationSec * 100) / words.length));
    const keywords = quoteText && accentBgr ? quoteKeywordSet(quoteText) : new Set();
    return words
        .map((w) => {
        const wnorm = normWord(w);
        const tag = `{\\k${cs}}`;
        if (keywords.size > 0 &&
            wnorm.length >= 3 &&
            wordMatchesQuote(wnorm, keywords)) {
            return `${tag}{\\c${accentBgr}}${escapeAssText(w)}{\\r}`;
        }
        return `${tag}${escapeAssText(w)}`;
    })
        .join(" ");
}
function clipRelativeCues(cues, span) {
    const clipDuration = span.endSeconds - span.startSeconds;
    const out = [];
    for (let i = 0; i < cues.length; i++) {
        const cue = cues[i];
        const end = cueEndSeconds(cues, i);
        if (end <= span.startSeconds)
            continue;
        if (cue.timestampSeconds >= span.endSeconds)
            break;
        const text = cleanCaptionLine(cue.text);
        if (!text)
            continue;
        const startRel = Math.max(0, cue.timestampSeconds - span.startSeconds);
        let endRel = Math.min(clipDuration, end - span.startSeconds);
        if (endRel <= startRel + 0.05) {
            endRel = Math.min(clipDuration, startRel + 2.2);
        }
        out.push({ startRel, endRel, text });
    }
    return out;
}
export function buildClipSpeechAss(input) {
    const styleDef = assStyleFor(input.captionStyle, input.aspectRatio, input.captionScale);
    const { x, y } = playResForAspect(input.aspectRatio);
    const header = assScriptHeader(styleDef, x, y);
    const rel = clipRelativeCues(input.cues, input.span);
    const posTag = assPosTag(input.aspectRatio, input.captionPosX ?? 50, input.captionPosY ?? 88);
    const lines = [header];
    for (const cue of rel) {
        const duration = cue.endRel - cue.startRel;
        let text;
        if (input.captionStyle === "pulse") {
            text = karaokeLine(cue.text, duration, input.highlightQuoteWords ? input.quoteText : undefined, styleDef.accent);
        }
        else if (input.highlightQuoteWords) {
            text = colorQuoteWordsInLine(cue.text, input.quoteText, styleDef.accent);
        }
        else {
            text = escapeAssText(cue.text);
        }
        lines.push(`Dialogue: 0,${toAssTime(cue.startRel)},${toAssTime(cue.endRel)},Default,,0,0,0,,${posTag}${text}`);
    }
    return lines.join("\n");
}
export async function writeClipSpeechCaptions(input) {
    const transcript = await fetchYouTubeCaptionTranscript(input.videoId);
    if ("error" in transcript || transcript.cues.length < 2) {
        return null;
    }
    const captionStyle = normalizeCaptionStyle(input.captionStyle);
    const aspectRatio = input.aspectRatio ?? "reel";
    const highlightQuoteWords = input.highlightQuoteWords !== false;
    const body = buildClipSpeechAss({
        cues: transcript.cues,
        span: input.span,
        quoteText: input.quoteText,
        captionStyle,
        aspectRatio,
        highlightQuoteWords,
        captionScale: input.captionScale,
        captionPosX: input.captionPosX,
        captionPosY: input.captionPosY,
    });
    if (!body.includes("Dialogue:"))
        return null;
    const assPath = path.join(input.workDir, "speech.ass");
    await fs.writeFile(assPath, body, "utf8");
    return assPath;
}
export async function getClipSpeechCuesForSpan(videoId, span) {
    const transcript = await fetchYouTubeCaptionTranscript(videoId);
    if ("error" in transcript || transcript.cues.length < 2) {
        return null;
    }
    const cues = clipRelativeCues(transcript.cues, span);
    return cues.length > 0 ? cues : null;
}
export function escapeSubtitlesPath(filePath) {
    return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}
