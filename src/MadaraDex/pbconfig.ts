import { ContentRating, SourceIntents, type ExtensionInfo } from "@paperback/types";

export default {
  name: "MadaraDex",
  description: "Extension that pulls manga from madaradex.org",
  version: "3.4.12",
  icon: "icon.png",
  language: "en",
  contentRating: ContentRating.ADULT,
  // 0.8 carried an "18+" YELLOW source tag; 0.9 renders the same as a badge.
  badges: [{ label: "18+", textColor: "#000000", backgroundColor: "#EAB308" }],
  developers: [{ name: "Rakha28", website: "https://github.com/Rakha28" }],
  capabilities: [
    SourceIntents.CHAPTER_PROVIDING,
    SourceIntents.SEARCH_RESULT_PROVIDING,
    SourceIntents.DISCOVER_SECTION_PROVIDING,
    SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
    SourceIntents.SETTINGS_FORM_PROVIDING,
  ],
} satisfies ExtensionInfo;
