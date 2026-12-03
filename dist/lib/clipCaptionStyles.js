import { escapeSubtitlesPath } from "./clipCaptions.js";
export const CAPTION_STYLE_IDS = [
    "classic",
    "bold",
    "minimal",
    "boxed",
    "neon",
    "brand",
    "sunset",
    "ice",
    "pulse",
];
export const CAPTION_SCALE_DEFAULT = 1.4;
export const CAPTION_SCALE_MIN = 0.75;
export const CAPTION_SCALE_MAX = 2.2;
export function normalizeCaptionScale(raw) {
    const n = raw ?? CAPTION_SCALE_DEFAULT;
    return Math.min(CAPTION_SCALE_MAX, Math.max(CAPTION_SCALE_MIN, n));
}
function scaleAssStyle(def, mul) {
    return {
        ...def,
        fontSize: Math.round(def.fontSize * mul),
        outlineW: Math.max(1, Math.round(def.outlineW * mul)),
        marginV: Math.round(def.marginV * mul),
        shadow: def.shadow > 0 ? Math.max(1, Math.round(def.shadow * mul)) : 0,
    };
}
export const CAPTION_STYLE_OPTIONS = [
    { id: "classic", label: "Classic", hint: "White, outlined" },
    { id: "bold", label: "Bold", hint: "Large heavy outline" },
    { id: "minimal", label: "Minimal", hint: "Soft white shadow" },
    { id: "boxed", label: "Boxed", hint: "Dark bar behind text" },
    { id: "neon", label: "Neon", hint: "Yellow / pink glow" },
    { id: "brand", label: "Brand", hint: "PodVerdict green" },
    { id: "sunset", label: "Sunset", hint: "Warm orange" },
    { id: "ice", label: "Ice", hint: "Cool cyan" },
    { id: "pulse", label: "Pulse", hint: "Word-by-word color fill" },
];
function fontScale(aspect) {
    switch (aspect) {
        case "landscape":
            return 1.15;
        case "square":
            return 1.05;
        default:
            return 1;
    }
}
function scaledSize(base, aspect) {
    return Math.round(base * fontScale(aspect));
}
export function assStyleFor(id, aspect, captionScale) {
    const mul = normalizeCaptionScale(captionScale);
    const fs = (n) => scaledSize(n, aspect);
    let def;
    switch (id) {
        case "bold":
            def = {
                fontSize: fs(32),
                bold: 1,
                primary: "&H00FFFFFF",
                secondary: "&H0000FFFF",
                outline: "&H00000000",
                outlineW: 3,
                shadow: 2,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(80, aspect),
                accent: "&H0000FFFF",
            };
            break;
        case "minimal":
            def = {
                fontSize: fs(26),
                bold: 0,
                primary: "&H00F5F5F5",
                secondary: "&H00D0E8FF",
                outline: "&H00000000",
                outlineW: 0,
                shadow: 2,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(64, aspect),
                accent: "&H00D0E8FF",
            };
            break;
        case "boxed":
            def = {
                fontSize: fs(30),
                bold: 1,
                primary: "&H00FFFFFF",
                secondary: "&H0000FFFF",
                outline: "&H00000000",
                outlineW: 1,
                shadow: 0,
                borderStyle: 3,
                backColour: "&H99000000",
                marginV: scaledSize(72, aspect),
                accent: "&H0000FFFF",
            };
            break;
        case "neon":
            def = {
                fontSize: fs(32),
                bold: 1,
                primary: "&H00FFFF00",
                secondary: "&H00FFCCFF",
                outline: "&H00FF00CC",
                outlineW: 2,
                shadow: 1,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(76, aspect),
                accent: "&H00FFCCFF",
            };
            break;
        case "brand":
            def = {
                fontSize: fs(30),
                bold: 1,
                primary: "&H0088D678",
                secondary: "&H0000FFFF",
                outline: "&H00000000",
                outlineW: 2,
                shadow: 1,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(72, aspect),
                accent: "&H0000FFFF",
            };
            break;
        case "sunset":
            def = {
                fontSize: fs(30),
                bold: 1,
                primary: "&H005080FF",
                secondary: "&H0099FFFF",
                outline: "&H00000000",
                outlineW: 2,
                shadow: 1,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(72, aspect),
                accent: "&H0099FFFF",
            };
            break;
        case "ice":
            def = {
                fontSize: fs(30),
                bold: 1,
                primary: "&H00FFFFCC",
                secondary: "&H00FFFFFF",
                outline: "&H00404080",
                outlineW: 2,
                shadow: 1,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(72, aspect),
                accent: "&H00FFFFFF",
            };
            break;
        case "pulse":
            def = {
                fontSize: fs(32),
                bold: 1,
                primary: "&H00CCCCCC",
                secondary: "&H0000FFFF",
                outline: "&H00000000",
                outlineW: 2,
                shadow: 1,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(76, aspect),
                accent: "&H0000FFFF",
            };
            break;
        default:
            def = {
                fontSize: fs(30),
                bold: 1,
                primary: "&H00FFFFFF",
                secondary: "&H0000FFFF",
                outline: "&H00000000",
                outlineW: 2,
                shadow: 1,
                borderStyle: 1,
                backColour: "&H00000000",
                marginV: scaledSize(72, aspect),
                accent: "&H0000FFFF",
            };
            break;
    }
    return scaleAssStyle(def, mul);
}
export function assScriptHeader(style, playResX, playResY) {
    return `[Script Info]
ScriptType: v4.00+
PlayResX: ${playResX}
PlayResY: ${playResY}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,${style.fontSize},${style.primary},${style.secondary},${style.outline},${style.backColour},${style.bold},0,0,0,100,100,0,0,${style.borderStyle},${style.outlineW},${style.shadow},2,48,48,${style.marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}
export function clampCaptionPercent(n, fallback) {
    const v = n ?? fallback;
    return Math.min(100, Math.max(0, v));
}
export function assPosTag(aspect, posX, posY) {
    const { x, y } = playResForAspect(aspect);
    const px = Math.round((clampCaptionPercent(posX, 50) / 100) * x);
    const py = Math.round((clampCaptionPercent(posY, 88) / 100) * y);
    return `{\\pos(${px},${py})}`;
}
export function playResForAspect(aspect) {
    switch (aspect) {
        case "landscape":
            return { x: 1920, y: 1080 };
        case "square":
            return { x: 1080, y: 1080 };
        default:
            return { x: 1080, y: 1920 };
    }
}
export function buildSubtitlesFilter(captionsPath, _styleId, _aspect) {
    const escaped = escapeSubtitlesPath(captionsPath);
    return `subtitles='${escaped}'`;
}
export function normalizeCaptionStyle(raw) {
    if (raw && CAPTION_STYLE_IDS.includes(raw)) {
        return raw;
    }
    return "classic";
}
export function buildQuoteDrawtextFilter(styleId, aspect, fontPath, quotePath, captionScale, quotePosY = 22, quotePosX = 50) {
    const font = fontPath.replace(/:/g, "\\:").replace(/'/g, "\\'");
    const mul = normalizeCaptionScale(captionScale);
    const fs = Math.round(scaledSize(42, aspect) * mul);
    const yFrac = clampCaptionPercent(quotePosY, 22) / 100;
    const y = `h*${yFrac.toFixed(3)}`;
    const xFrac = clampCaptionPercent(quotePosX, 50) / 100;
    const x = `(w*${xFrac.toFixed(3)})-(text_w/2)`;
    switch (styleId) {
        case "brand":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs}:fontcolor=#78D688:box=1:boxcolor=black@0.5:boxborderw=14:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
        case "sunset":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs}:fontcolor=#FF9050:box=1:boxcolor=black@0.5:boxborderw=14:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
        case "ice":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs}:fontcolor=#CCE8FF:box=1:boxcolor=black@0.55:boxborderw=14:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
        case "minimal":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs - 6}:fontcolor=white@0.95:shadowcolor=black@0.6:shadowx=2:shadowy=2:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
        case "neon":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs}:fontcolor=#FFE033:borderw=2:bordercolor=#FF00AA:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
        case "boxed":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs - 2}:fontcolor=white:box=1:boxcolor=black@0.72:boxborderw=18:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
        case "bold":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs + 4}:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=16:x=${x}:y=${y}:w=w*0.86:line_spacing=8`;
        case "pulse":
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs}:fontcolor=white:box=1:boxcolor=black@0.5:boxborderw=14:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
        default:
            return `drawtext=fontfile='${font}':textfile='${quotePath}':fontsize=${fs}:fontcolor=white:box=1:boxcolor=black@0.5:boxborderw=14:x=${x}:y=${y}:w=w*0.86:line_spacing=6`;
    }
}
