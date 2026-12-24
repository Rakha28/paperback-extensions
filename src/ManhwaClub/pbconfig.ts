import { ContentRating, SourceIntents, type ExtensionInfo } from "@paperback/types";

export default {
  name: "ManhwaClub",
  description: "Extension that pulls manga from manhwaclub.net",
  version: "1.0.0",
  icon: "icon.png",
  language: "en",
  contentRating: ContentRating.ADULT,
  badges: [{ label: "18+", textColor: "#000000", backgroundColor: "#EAB308" }],
  developers: [{ name: "Rakha28", website: "https://github.com/Rakha28" }],
  capabilities: [
    SourceIntents.CHAPTER_PROVIDING,
    SourceIntents.SEARCH_RESULT_PROVIDING,
    SourceIntents.DISCOVER_SECTION_PROVIDING,
    // No challenge was seen live; this lets a challenge in the app open the bypass
    // flow and lets cloudflareBypassCompleted keep the cookies it returns.
    SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
  ],
} satisfies ExtensionInfo;
