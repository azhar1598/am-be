import { z } from "zod";
export const claimVerdictSchema = z.enum([
    "Verified",
    "Nuanced",
    "Disputed",
    "Unverified",
]);
const sourceSchema = z.object({
    title: z.string().min(1).max(240),
    url: z.string().url(),
});
const chapterSchema = z.object({
    timestampSeconds: z.number().int().nonnegative(),
    formattedTime: z.string().min(1).max(12),
    title: z.string().min(1).max(160),
    summary: z.string().min(1).max(600),
});
const claimSchema = z.object({
    timestampSeconds: z.number().int().nonnegative(),
    formattedTime: z.string().min(1).max(12),
    speaker: z.string().min(1).max(120),
    claimText: z.string().min(1).max(1000),
    verdict: claimVerdictSchema,
    explanation: z.string().min(1).max(2000),
    sources: z.array(sourceSchema).max(6),
});
const speakerSchema = z.object({
    name: z.string().min(1).max(120),
    role: z.enum(["host", "guest", "speaker", "narrator", "unknown"]),
    note: z.string().max(240).optional(),
});
export const episodeMomentSchema = z.object({
    timestampSeconds: z.number().int().nonnegative(),
    formattedTime: z.string().min(1).max(12),
    label: z.enum(["lineOfTheDay", "keyMoment", "lighterMoment"]),
    text: z.string().min(5).max(480),
    speaker: z.string().max(120).optional(),
    whyItMatters: z.string().max(280).optional(),
});
export const transcriptMomentsSchema = z.object({
    source: z.enum(["captions", "unavailable"]),
    captionLanguage: z.string().min(2).max(12).optional(),
    unavailableReason: z.string().max(80).optional(),
    unavailableDetail: z.string().max(400).optional(),
    lineOfTheDay: episodeMomentSchema.optional(),
    keyMoments: z.array(episodeMomentSchema).max(5).optional(),
    lighterMoments: z.array(episodeMomentSchema).max(5).optional(),
});
export const episodeAnalysisSchema = z.object({
    seoHeadline: z.string().min(5).max(180),
    editorialVerdict: z.string().min(20).max(800),
    durationSeconds: z.number().int().min(1).max(86_400),
    credibilityScore: z.number().int().min(0).max(100),
    signalToNoiseScore: z.number().int().min(0).max(100),
    timeSavedMinutes: z.number().int().min(0).max(1440),
    skipIntroUntilSeconds: z.number().int().nonnegative(),
    hostTalkPercentage: z.number().min(0).max(100),
    guestTalkPercentage: z.number().min(0).max(100),
    skipToGoldChapters: z.array(chapterSchema).min(1).max(8),
    claims: z.array(claimSchema).max(30),
    seoArticleMarkdown: z.string().min(50).max(30_000),
    // Richer metadata-only dossier fields (optional for older cached episodes)
    topic: z.string().min(3).max(240).optional(),
    showName: z.string().min(1).max(180).optional(),
    format: z
        .enum(["interview", "solo", "panel", "debate", "documentary", "other"])
        .optional(),
    audience: z.string().min(3).max(240).optional(),
    speakers: z.array(speakerSchema).max(12).optional(),
    keyThemes: z.array(z.string().min(1).max(120)).max(12).optional(),
    whyListen: z.string().min(10).max(600).optional(),
    whoShouldSkip: z.string().min(10).max(600).optional(),
    language: z.string().min(2).max(60).optional(),
    publishedAt: z.string().min(8).max(40).optional(),
    freshnessLabel: z.string().min(5).max(120).optional(),
    youtubeCategory: z.string().min(1).max(80).optional(),
    hasCaptions: z.boolean().optional(),
    captionLanguages: z.array(z.string().min(2).max(12)).max(12).optional(),
    channelReachLabel: z.string().min(3).max(80).optional(),
    isLiveRecording: z.boolean().optional(),
    chapterSource: z.enum(["youtube", "description", "inferred"]).optional(),
    transcriptMoments: transcriptMomentsSchema.optional(),
});
export const SAMPLE_EPISODES = [
    {
        id: "sample-procrastination",
        videoId: "arj7oStGLkU",
        slug: "tim-urban-inside-the-mind-of-a-master-procrastinator",
        youtubeUrl: "https://www.youtube.com/watch?v=arj7oStGLkU",
        title: "Inside the mind of a master procrastinator",
        channelName: "TED",
        thumbnailUrl: "https://i.ytimg.com/vi/arj7oStGLkU/maxresdefault.jpg",
        durationSeconds: 843,
        credibilityScore: 82,
        signalToNoiseScore: 91,
        checksCount: 12847,
        createdAt: "2026-10-28T12:00:00.000Z",
        analysis: {
            seoHeadline: "Tim Urban’s procrastination theory is memorable—just don’t mistake the monkey for a diagnosis",
            editorialVerdict: "A vivid, unusually efficient explanation of why long-deadline work goes wrong. The psychology is directionally sound, but its comic characters are metaphors—not validated clinical models.",
            durationSeconds: 843,
            credibilityScore: 82,
            signalToNoiseScore: 91,
            timeSavedMinutes: 3,
            skipIntroUntilSeconds: 48,
            hostTalkPercentage: 2,
            guestTalkPercentage: 98,
            skipToGoldChapters: [
                {
                    timestampSeconds: 98,
                    formattedTime: "01:38",
                    title: "The rational decision-maker meets the monkey",
                    summary: "The talk’s central mental model arrives quickly and explains short-term reward seeking.",
                },
                {
                    timestampSeconds: 346,
                    formattedTime: "05:46",
                    title: "Why deadlines activate action",
                    summary: "The Panic Monster reframes the external pressure that interrupts avoidance.",
                },
                {
                    timestampSeconds: 650,
                    formattedTime: "10:50",
                    title: "The dangerous kind of procrastination",
                    summary: "The strongest section shifts from jokes to goals that have no deadline at all.",
                },
            ],
            claims: [
                {
                    timestampSeconds: 122,
                    formattedTime: "02:02",
                    speaker: "Tim Urban",
                    claimText: "Procrastinators have an Instant Gratification Monkey that takes control of decisions.",
                    verdict: "Nuanced",
                    explanation: "This is a useful metaphor for present bias and impulsive reward selection, not a literal neurological model.",
                    sources: [
                        {
                            title: "Present bias and intertemporal choice",
                            url: "https://www.behavioraleconomics.com/resources/mini-encyclopedia-of-be/present-bias/",
                        },
                    ],
                },
                {
                    timestampSeconds: 384,
                    formattedTime: "06:24",
                    speaker: "Tim Urban",
                    claimText: "A looming deadline can trigger a panic response that finally overcomes procrastination.",
                    verdict: "Verified",
                    explanation: "Research consistently links temporal proximity, task aversiveness, and self-regulation failure with procrastination patterns.",
                    sources: [
                        {
                            title: "The nature of procrastination: a meta-analytic review",
                            url: "https://pubmed.ncbi.nlm.nih.gov/17201571/",
                        },
                    ],
                },
                {
                    timestampSeconds: 691,
                    formattedTime: "11:31",
                    speaker: "Tim Urban",
                    claimText: "Long-term procrastination without deadlines can become a source of lasting unhappiness and regret.",
                    verdict: "Verified",
                    explanation: "Chronic procrastination is associated with lower wellbeing, stress, and adverse health and performance outcomes, although causality varies.",
                    sources: [
                        {
                            title: "Procrastination and health outcomes",
                            url: "https://www.apa.org/gradpsych/2010/01/procrastination",
                        },
                    ],
                },
            ],
            seoArticleMarkdown: "## The argument in one minute\n\nUrban turns procrastination into three characters: a rational planner, an instant-gratification monkey, and a panic monster. The model works because it is legible, not because it is clinical.\n\n## What holds up\n\nBehavioral research supports present bias, task aversion, and deadline proximity as important parts of procrastination. The talk’s most valuable move is distinguishing deadline-driven delay from ambitions that never create urgency.\n\n## What to keep in perspective\n\nThe character model cannot explain every cause of procrastination. Anxiety, depression, ADHD, perfectionism, and environmental constraints require more specific assessment.",
        },
    },
    {
        id: "sample-vulnerability",
        videoId: "iCvmsMzlF7o",
        slug: "brene-brown-the-power-of-vulnerability",
        youtubeUrl: "https://www.youtube.com/watch?v=iCvmsMzlF7o",
        title: "The power of vulnerability",
        channelName: "TED",
        thumbnailUrl: "https://i.ytimg.com/vi/iCvmsMzlF7o/maxresdefault.jpg",
        durationSeconds: 1219,
        credibilityScore: 76,
        signalToNoiseScore: 84,
        checksCount: 9321,
        createdAt: "2026-10-22T12:00:00.000Z",
        analysis: {
            seoHeadline: "Brené Brown makes vulnerability feel measurable—even where the evidence stays qualitative",
            editorialVerdict: "A compelling synthesis of interviews about connection, shame, and belonging. Its emotional insight is stronger than its ability to establish broad causal claims.",
            durationSeconds: 1219,
            credibilityScore: 76,
            signalToNoiseScore: 84,
            timeSavedMinutes: 5,
            skipIntroUntilSeconds: 72,
            hostTalkPercentage: 1,
            guestTalkPercentage: 99,
            skipToGoldChapters: [
                {
                    timestampSeconds: 214,
                    formattedTime: "03:34",
                    title: "Connection gives life meaning",
                    summary: "Brown frames social connection as the organizing theme of her qualitative research.",
                },
                {
                    timestampSeconds: 546,
                    formattedTime: "09:06",
                    title: "What wholehearted people shared",
                    summary: "The central finding links belonging with a belief in personal worthiness.",
                },
                {
                    timestampSeconds: 958,
                    formattedTime: "15:58",
                    title: "The cost of numbing discomfort",
                    summary: "The talk’s practical conclusion: selective emotional numbing is difficult to sustain.",
                },
            ],
            claims: [
                {
                    timestampSeconds: 233,
                    formattedTime: "03:53",
                    speaker: "Brené Brown",
                    claimText: "Connection is why we are here; it gives purpose and meaning to our lives.",
                    verdict: "Nuanced",
                    explanation: "Strong evidence connects social relationships with wellbeing and health, but purpose is personally and culturally variable.",
                    sources: [
                        {
                            title: "Social relationships and mortality risk",
                            url: "https://pubmed.ncbi.nlm.nih.gov/20668659/",
                        },
                    ],
                },
                {
                    timestampSeconds: 577,
                    formattedTime: "09:37",
                    speaker: "Brené Brown",
                    claimText: "People with a strong sense of love and belonging believe they are worthy of love and belonging.",
                    verdict: "Nuanced",
                    explanation: "This accurately describes Brown’s qualitative coding, but it should not be generalized as a universal causal rule.",
                    sources: [
                        {
                            title: "Standards for reporting qualitative research",
                            url: "https://www.equator-network.org/reporting-guidelines/srqr/",
                        },
                    ],
                },
                {
                    timestampSeconds: 985,
                    formattedTime: "16:25",
                    speaker: "Brené Brown",
                    claimText: "You cannot selectively numb emotion.",
                    verdict: "Unverified",
                    explanation: "Emotional suppression can have broad effects, but the absolute wording exceeds what the cited talk demonstrates.",
                    sources: [
                        {
                            title: "Emotion regulation: current status and future prospects",
                            url: "https://pubmed.ncbi.nlm.nih.gov/24396273/",
                        },
                    ],
                },
            ],
            seoArticleMarkdown: "## The central thesis\n\nBrown argues that vulnerability is not weakness but a condition of meaningful connection. Her evidence comes primarily from qualitative interviews and thematic coding.\n\n## What the talk does well\n\nIt translates shame and belonging into language audiences can use. Research beyond the talk strongly supports the importance of social connection.\n\n## Where to be careful\n\nMemorable absolute statements—especially about numbing emotion—work rhetorically but need narrower scientific wording.",
        },
    },
];
