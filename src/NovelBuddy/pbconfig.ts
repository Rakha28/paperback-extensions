import { ContentRating, SourceIntents, type ExtensionInfo } from "@paperback/types";

export default {
    name: "NovelBuddy",
    description: "Extension for NovelBuddy: read and discover English light and web novels.",
    version: "1.0.0",
    icon: "icon.png",
    language: "en",
    contentRating: ContentRating.MATURE,
    badges: [{ label: "Novels", textColor: "#FFFFFF", backgroundColor: "#0F766E" }],
    developers: [{ name: "Rakha28", website: "https://github.com/Rakha28" }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
    ],
} satisfies ExtensionInfo;
