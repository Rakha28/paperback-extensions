import { ContentRating, SourceIntents, type ExtensionInfo } from "@paperback/types";

export default {
  name: "Mangahub",
  description: "Extension that pulls manga from mangahub.io",
  version: "3.2.2",
  icon: "icon.png",
  language: "en",
  contentRating: ContentRating.MATURE,
  badges: [{ label: "Buggy", textColor: "#ffffff", backgroundColor: "#991B1B" }],
  developers: [{ name: "Rakha28", website: "https://github.com/Rakha28" }],
  capabilities: [
    SourceIntents.CHAPTER_PROVIDING,
    SourceIntents.SEARCH_RESULT_PROVIDING,
    SourceIntents.DISCOVER_SECTION_PROVIDING,
    SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
    SourceIntents.SETTINGS_FORM_PROVIDING,
  ],
} satisfies ExtensionInfo;
