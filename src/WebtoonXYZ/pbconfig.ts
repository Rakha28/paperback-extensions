import { ContentRating, SourceIntents, type ExtensionInfo } from "@paperback/types";

/**
 * WebtoonXYZ — 0.9 port of the 0.8 Madara source.
 *
 * The 0.8 source shipped a single "18+" source tag; the 0.9 equivalent is a badge. The site is
 * still a stock WordPress Madara install behind Cloudflare.
 */
export default {
    name: "WebtoonXYZ",
    description: "Extension that pulls manga from www.webtoon.xyz",
    version: "3.4.0",
    icon: "icon.png",
    language: "en",
    contentRating: ContentRating.ADULT,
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
