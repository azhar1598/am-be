export type DiscoverPodcasterOption = {
  id: string;
  label: string;
  /** YouTube @handle */
  handle: string;
  /** When known — skips a channels.list lookup */
  channelId?: string;
  hint?: string;
};

/** Popular YouTube-first podcast channels (editable list). */
export const DISCOVER_PODCASTERS: DiscoverPodcasterOption[] = [
  {
    id: "joe-rogan",
    label: "Joe Rogan Experience",
    handle: "@JoeRogan",
    channelId: "UCzQUP1qoWDoEbmsQxvdjxgQ",
  },
  {
    id: "lex-fridman",
    label: "Lex Fridman",
    handle: "@lexfridman",
    channelId: "UCSHZKyawb77ixDdsGogPjxg",
  },
  {
    id: "huberman",
    label: "Huberman Lab",
    handle: "@hubermanlab",
    channelId: "UC2D2CMWXiWaJNlJqgOL3v0A",
  },
  {
    id: "diary-ceo",
    label: "Diary of a CEO",
    handle: "@TheDiaryOfACEO",
    channelId: "UCGqgp03K2KrBC97JDx1awpA",
  },
  {
    id: "all-in",
    label: "All-In Podcast",
    handle: "@allin",
    channelId: "UCiZiftzDi12QjVzD232yb_w",
  },
  {
    id: "dwarkesh",
    label: "Dwarkesh Patel",
    handle: "@dwarkeshpatel",
    channelId: "UCsHmkjVr8bmXF-m3evn23IA",
  },
  {
    id: "pbd",
    label: "PBD Podcast",
    handle: "@PBDPodcast",
    channelId: "UC47mRAe69i1-SWf_wZ_bTXg",
  },
  {
    id: "shawn-ryan",
    label: "Shawn Ryan Show",
    handle: "@ShawnRyanShow",
    channelId: "UCkoujZQzawIVi6pE3r6zJXQ",
  },
  {
    id: "flagrant",
    label: "Flagrant",
    handle: "@FlagrantPod",
    channelId: "UC6n8I1UDuZ3Epj589bmXd7Q",
  },
  {
    id: "modern-wisdom",
    label: "Modern Wisdom",
    handle: "@ChrisWillx",
    channelId: "UCgGimk4qmC4d05zXZn2wVBA",
  },
  {
    id: "theo-von",
    label: "Theo Von",
    handle: "@TheoVon",
    channelId: "UCqoq2_e5yjnPG3KwuK5tB3Q",
  },
  {
    id: "acquired",
    label: "Acquired",
    handle: "@AcquiredFM",
    channelId: "UCMtFAgy6S_VXI8kJbhBoxDw",
  },
];

export function getDiscoverPodcaster(
  id: string | undefined | null,
): DiscoverPodcasterOption | null {
  if (!id?.trim()) return null;
  return (
    DISCOVER_PODCASTERS.find((p) => p.id === id.trim()) ?? null
  );
}