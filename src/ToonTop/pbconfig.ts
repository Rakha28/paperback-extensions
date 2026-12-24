// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ToonTop (https://toontop.io) Paperback 0.9 extension configuration.
 *
 * Ported from kitty-extensions-0.9 src/ToonTop/pbconfig.ts
 * (Copyright © 2026 kittycatgit, GPL-3.0-or-later, commit 24b0cd7a), adapted for the
 * Rakha28 Paperback 0.9 repository: adult source rating, 18+ badge, repository developer.
 */
import { ContentRating, SourceIntents, type ExtensionInfo } from "@paperback/types";

export default {
  name: "ToonTop",
  description: "Extension that pulls manga from toontop.io",
  version: "1.0.0",
  icon: "icon.png",
  language: "en",
  contentRating: ContentRating.ADULT,
  // Same yellow "18+" source tag MadaraDex, ManhwaToon and the other adult sources carry.
  badges: [{ label: "18+", textColor: "#000000", backgroundColor: "#EAB308" }],
  developers: [{ name: "Rakha28", website: "https://github.com/Rakha28" }],
  capabilities: [
    SourceIntents.CHAPTER_PROVIDING,
    SourceIntents.SEARCH_RESULT_PROVIDING,
    SourceIntents.DISCOVER_SECTION_PROVIDING,
    SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
  ],
} satisfies ExtensionInfo;
