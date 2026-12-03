import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ffmpegStatic from "ffmpeg-static";
import { env } from "../config/env.js";
const AUDIO_EXT = new Set([".mp3", ".m4a", ".wav", ".aac", ".ogg"]);
const bundledFfmpeg = typeof ffmpegStatic === "string" ? ffmpegStatic : null;
function resolveFfmpeg() {
    const fromEnv = process.env.PODVERDICT_FFMPEG?.trim();
    if (fromEnv)
        return fromEnv;
    if (bundledFfmpeg)
        return bundledFfmpeg;
    return "ffmpeg";
}
function backendRoot() {
    return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}
export function clipBedsDirectory() {
    const fromEnv = env.clipBedsDir.trim();
    if (fromEnv)
        return path.resolve(fromEnv);
    return path.join(backendRoot(), "assets", "clip-beds");
}
const BUILTIN_LABELS = {
    "podverdict-soft-pad": "Soft pad",
    "podverdict-warm-ambient": "Warm ambient",
    "podverdict-gentle-rise": "Gentle rise",
    "podverdict-deep-focus": "Deep focus",
};
function labelFromFilename(filename) {
    const base = filename.replace(/\.[^.]+$/, "");
    const id = idFromFilename(filename);
    if (BUILTIN_LABELS[id])
        return BUILTIN_LABELS[id];
    return base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}
function idFromFilename(filename) {
    return filename.replace(/\.[^.]+$/, "");
}
function bedSortRank(filename) {
    if (filename.startsWith("pixabay-"))
        return 0;
    if (filename.startsWith("podverdict-"))
        return 2;
    return 1;
}
async function listFilesInDir(dir, pixabayMeta = {}) {
    try {
        const names = await fs.readdir(dir);
        return names
            .filter((name) => AUDIO_EXT.has(path.extname(name).toLowerCase()))
            .sort((a, b) => bedSortRank(a) - bedSortRank(b) || a.localeCompare(b))
            .map((filename) => {
            const id = idFromFilename(filename);
            return {
                id,
                label: pixabayMeta[id]?.label ?? labelFromFilename(filename),
                filename,
                builtin: filename.startsWith("podverdict-"),
            };
        });
    }
    catch {
        return [];
    }
}
const BED_LOOP_SEC = 52;
/** Bump to regenerate louder built-in beds on disk. */
const BUILTIN_BEDS_VERSION = 2;
const BED_MASTERING = ",volume=2.8,alimiter=limit=0.92:attack=5:release=80";
/** PodVerdict-owned beds (synthetic ambient). Safe for social clips; no license needed. */
const BUILTIN_CLIP_BEDS = [
    {
        filename: "podverdict-soft-pad.mp3",
        ffmpegArgs: [
            "-f",
            "lavfi",
            "-i",
            `anoisesrc=d=${BED_LOOP_SEC}:c=pink:amplitude=0.045,lowpass=f=600,highpass=f=90,afade=t=in:st=0:d=2,afade=t=out:st=${BED_LOOP_SEC - 2}:d=2`,
            "-af",
            `volume=2.5,alimiter=limit=0.92`,
            "-t",
            String(BED_LOOP_SEC),
            "-q:a",
            "4",
        ],
    },
    {
        filename: "podverdict-warm-ambient.mp3",
        ffmpegArgs: [
            "-f",
            "lavfi",
            "-i",
            `anoisesrc=color=white:duration=${BED_LOOP_SEC}:amplitude=0.004,lowpass=f=500`,
            "-f",
            "lavfi",
            "-i",
            `sine=frequency=164.81:duration=${BED_LOOP_SEC}`,
            "-f",
            "lavfi",
            "-i",
            `sine=frequency=246.94:duration=${BED_LOOP_SEC}`,
            "-filter_complex",
            `[0:a]volume=0.55[a0];[1:a]volume=0.22[a1];[2:a]volume=0.16[a2];[a0][a1][a2]amix=inputs=3:duration=longest:normalize=0,afade=t=in:d=2,afade=t=out:st=${BED_LOOP_SEC - 2}:d=2${BED_MASTERING}`,
            "-t",
            String(BED_LOOP_SEC),
            "-q:a",
            "5",
        ],
    },
    {
        filename: "podverdict-gentle-rise.mp3",
        ffmpegArgs: [
            "-f",
            "lavfi",
            "-i",
            `sine=frequency=196:duration=${BED_LOOP_SEC}`,
            "-f",
            "lavfi",
            "-i",
            `sine=frequency=293.66:duration=${BED_LOOP_SEC}`,
            "-f",
            "lavfi",
            "-i",
            `sine=frequency=392:duration=${BED_LOOP_SEC}`,
            "-filter_complex",
            `[0:a]volume=0.18[a0];[1:a]volume=0.12[a1];[2:a]volume=0.09[a2];[a0][a1][a2]amix=inputs=3:duration=longest:normalize=0,tremolo=f=0.15:d=0.12,afade=t=in:d=2,afade=t=out:st=${BED_LOOP_SEC - 2}:d=2${BED_MASTERING}`,
            "-t",
            String(BED_LOOP_SEC),
            "-q:a",
            "5",
        ],
    },
    {
        filename: "podverdict-deep-focus.mp3",
        ffmpegArgs: [
            "-f",
            "lavfi",
            "-i",
            `anoisesrc=d=${BED_LOOP_SEC}:c=brown:amplitude=0.02,lowpass=f=280`,
            "-f",
            "lavfi",
            "-i",
            `sine=frequency=82.41:duration=${BED_LOOP_SEC}`,
            "-filter_complex",
            `[0:a]volume=0.45[a0];[1:a]volume=0.2[a1];[a0][a1]amix=inputs=2:duration=longest:normalize=0,afade=t=in:d=2,afade=t=out:st=${BED_LOOP_SEC - 2}:d=2${BED_MASTERING}`,
            "-t",
            String(BED_LOOP_SEC),
            "-q:a",
            "6",
        ],
    },
];
async function fileExists(filePath) {
    try {
        await fs.access(filePath);
        return true;
    }
    catch {
        return false;
    }
}
async function generateBuiltinBed(spec, outPath) {
    const ffmpeg = resolveFfmpeg();
    await new Promise((resolve, reject) => {
        const child = spawn(ffmpeg, ["-y", ...spec.ffmpegArgs, outPath], {
            stdio: ["ignore", "ignore", "pipe"],
        });
        let err = "";
        child.stderr?.on("data", (c) => {
            err += c.toString();
        });
        child.on("error", reject);
        child.on("close", (code) => {
            if (code === 0)
                resolve();
            else
                reject(new Error(err.slice(-300) || `ffmpeg exited ${code}`));
        });
    });
}
async function readBuiltinBedsVersion(dir) {
    try {
        const raw = await fs.readFile(path.join(dir, ".podverdict-beds-version"), "utf8");
        return Number.parseInt(raw.trim(), 10) || 0;
    }
    catch {
        return 0;
    }
}
/** Ensure built-in ambient beds exist (generated locally; royalty-free for PodVerdict). */
export async function ensureDefaultClipBeds() {
    const dir = clipBedsDirectory();
    await fs.mkdir(dir, { recursive: true });
    const onDiskVersion = await readBuiltinBedsVersion(dir);
    const mustRegen = onDiskVersion < BUILTIN_BEDS_VERSION;
    for (const spec of BUILTIN_CLIP_BEDS) {
        const out = path.join(dir, spec.filename);
        if (!mustRegen && (await fileExists(out)))
            continue;
        try {
            await generateBuiltinBed(spec, out);
        }
        catch (error) {
            console.warn(`[podverdict] could not generate bed ${spec.filename}:`, error);
        }
    }
    if (mustRegen) {
        await fs
            .writeFile(path.join(dir, ".podverdict-beds-version"), String(BUILTIN_BEDS_VERSION), "utf8")
            .catch(() => undefined);
    }
}
export async function listClipBedTracks() {
    await ensureDefaultClipBeds();
    const dir = clipBedsDirectory();
    let pixabayMeta = {};
    try {
        const { loadPixabayBedMeta } = await import("./clipBedTrending.js");
        pixabayMeta = await loadPixabayBedMeta();
    }
    catch {
        pixabayMeta = {};
    }
    return listFilesInDir(dir, pixabayMeta);
}
export async function resolveClipBedPath(trackId) {
    const tracks = await listClipBedTracks();
    if (trackId?.trim()) {
        const hit = tracks.find((t) => t.id === trackId.trim());
        if (hit)
            return path.join(clipBedsDirectory(), hit.filename);
    }
    if (tracks[0]) {
        return path.join(clipBedsDirectory(), tracks[0].filename);
    }
    const legacy = env.clipBedAudioPath.trim();
    return legacy || null;
}
