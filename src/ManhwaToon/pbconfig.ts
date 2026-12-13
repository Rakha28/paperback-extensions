import { ContentRating, SourceIntents, type ExtensionInfo } from "@paperback/types";

export default {
  name: "ManhwaToon",
  description: "Extension that pulls manga from manhwatoon.com",
  version: "1.0.0",
  icon: "icon.png",
  language: "en",
  contentRating: ContentRating.ADULT,
  // Same yellow "18+" source tag MadaraDex and the other adult sources carry.
  badges: [{ label: "18+", textColor: "#000000", backgroundColor: "#EAB308" }],
  developers: [{ name: "Rakha28", website: "https://github.com/Rakha28" }],
  capabilities: [
    SourceIntents.CHAPTER_PROVIDING,
    SourceIntents.SEARCH_RESULT_PROVIDING,
    SourceIntents.DISCOVER_SECTION_PROVIDING,
  ],
} satisfies ExtensionInfo;
