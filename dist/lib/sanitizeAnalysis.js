function truncate(value, max) {
    const trimmed = value.trim();
    if (trimmed.length <= max)
        return trimmed;
    return trimmed.slice(0, max).trimEnd();
}
function asRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value)
        ? value
        : null;
}
/**
 * Clip model output to schema bounds so occasional long strings do not fail analysis.
 */
export function sanitizeAnalysisPayload(input) {
    const data = asRecord(input);
    if (!data)
        return input;
    if (typeof data.seoHeadline === "string") {
        data.seoHeadline = truncate(data.seoHeadline, 180);
    }
    if (typeof data.editorialVerdict === "string") {
        data.editorialVerdict = truncate(data.editorialVerdict, 800);
    }
    if (typeof data.seoArticleMarkdown === "string") {
        data.seoArticleMarkdown = truncate(data.seoArticleMarkdown, 30_000);
    }
    if (typeof data.topic === "string") {
        data.topic = truncate(data.topic, 240);
    }
    if (typeof data.showName === "string") {
        data.showName = truncate(data.showName, 180);
    }
    if (typeof data.audience === "string") {
        data.audience = truncate(data.audience, 240);
    }
    if (typeof data.whyListen === "string") {
        data.whyListen = truncate(data.whyListen, 600);
    }
    if (typeof data.whoShouldSkip === "string") {
        data.whoShouldSkip = truncate(data.whoShouldSkip, 600);
    }
    if (typeof data.language === "string") {
        data.language = truncate(data.language, 60);
    }
    if (Array.isArray(data.keyThemes)) {
        data.keyThemes = data.keyThemes
            .map((theme) => (typeof theme === "string" ? truncate(theme, 120) : theme))
            .filter((theme) => typeof theme === "string" && theme.length > 0)
            .slice(0, 12);
    }
    if (Array.isArray(data.speakers)) {
        data.speakers = data.speakers.slice(0, 12).map((speaker) => {
            const row = asRecord(speaker);
            if (!row)
                return speaker;
            if (typeof row.name === "string")
                row.name = truncate(row.name, 120);
            if (typeof row.note === "string")
                row.note = truncate(row.note, 240);
            return row;
        });
    }
    if (Array.isArray(data.skipToGoldChapters)) {
        data.skipToGoldChapters = data.skipToGoldChapters.slice(0, 8).map((chapter) => {
            const row = asRecord(chapter);
            if (!row)
                return chapter;
            if (typeof row.formattedTime === "string") {
                row.formattedTime = truncate(row.formattedTime, 12);
            }
            if (typeof row.title === "string")
                row.title = truncate(row.title, 160);
            if (typeof row.summary === "string")
                row.summary = truncate(row.summary, 600);
            return row;
        });
    }
    if (Array.isArray(data.claims)) {
        data.claims = data.claims.slice(0, 30).map((claim) => {
            const row = asRecord(claim);
            if (!row)
                return claim;
            if (typeof row.formattedTime === "string") {
                row.formattedTime = truncate(row.formattedTime, 12);
            }
            if (typeof row.speaker === "string")
                row.speaker = truncate(row.speaker, 120);
            if (typeof row.claimText === "string") {
                row.claimText = truncate(row.claimText, 1000);
            }
            if (typeof row.explanation === "string") {
                row.explanation = truncate(row.explanation, 2000);
            }
            if (Array.isArray(row.sources)) {
                row.sources = row.sources.slice(0, 6).map((source) => {
                    const sourceRow = asRecord(source);
                    if (!sourceRow)
                        return source;
                    if (typeof sourceRow.title === "string") {
                        sourceRow.title = truncate(sourceRow.title, 240);
                    }
                    return sourceRow;
                });
            }
            return row;
        });
    }
    const moments = asRecord(data.transcriptMoments);
    if (moments) {
        const trimMoment = (row) => {
            const m = asRecord(row);
            if (!m)
                return row;
            if (typeof m.text === "string")
                m.text = truncate(m.text, 480);
            if (typeof m.whyItMatters === "string") {
                m.whyItMatters = truncate(m.whyItMatters, 280);
            }
            if (typeof m.speaker === "string")
                m.speaker = truncate(m.speaker, 120);
            return m;
        };
        if (moments.lineOfTheDay)
            moments.lineOfTheDay = trimMoment(moments.lineOfTheDay);
        if (Array.isArray(moments.keyMoments)) {
            moments.keyMoments = moments.keyMoments
                .slice(0, 5)
                .map(trimMoment);
        }
        if (Array.isArray(moments.lighterMoments)) {
            moments.lighterMoments = moments.lighterMoments
                .slice(0, 5)
                .map(trimMoment);
        }
        data.transcriptMoments = moments;
    }
    return data;
}
