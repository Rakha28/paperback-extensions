import {
    AdvancedSearchForm,
    InputRow,
    LabelRow,
    Section,
    SelectRow,
    TriStateSelectRow,
    closureSelector,
} from "@paperback/types";
import type { FormSectionElement, Metadata, SearchQuery } from "@paperback/types";
import {
    STATUS_OPTIONS,
    TYPE_OPTIONS,
    parseChapterLimit,
    readSearchMetadata,
    type NovelBuddyOption,
    type NovelBuddySearchMetadata,
} from "./models";

/**
 * Advanced search for NovelBuddy. The form only edits local state: the title,
 * metadata and chosen sort are read by getSearchResults in main.ts.
 */
export class NovelBuddySearchForm extends AdvancedSearchForm {
    private readonly genreOptions: NovelBuddyOption[];
    private selectedGenres: Record<string, "included" | "excluded">;
    private status: string;
    private type: string;
    private author: string;
    private minChapters: string;
    private maxChapters: string;

    constructor(genres: NovelBuddyOption[], query: SearchQuery<Metadata>) {
        super();
        this.genreOptions = genres.map((genre) => ({ id: genre.id, title: genre.title }));

        const metadata = readSearchMetadata(query.metadata);
        const offered = new Set(this.genreOptions.map((genre) => genre.id));
        const selected: Record<string, "included" | "excluded"> = {};
        for (const [slug, state] of Object.entries(metadata.genres ?? {})) {
            if (offered.has(slug)) selected[slug] = state;
        }
        this.selectedGenres = selected;
        this.status = metadata.status ?? "";
        this.type = metadata.type ?? "";
        this.author = metadata.author ?? "";
        this.minChapters = metadata.minChapters === undefined ? "" : String(metadata.minChapters);
        this.maxChapters = metadata.maxChapters === undefined ? "" : String(metadata.maxChapters);
    }

    override getSections(): FormSectionElement<unknown>[] {
        const sections: FormSectionElement<unknown>[] = [];

        if (this.genreOptions.length > 0) {
            sections.push(
                Section(
                    {
                        id: "genres",
                        header: "Genres",
                        footer:
                            "Tap once to include a genre, twice to exclude it. Included genres are matched together.",
                    },
                    [
                        TriStateSelectRow("genres", {
                            title: "Genres",
                            subtitle: "Include or exclude as many as you like.",
                            layout: "flow",
                            value: this.selectedGenres,
                            items: this.genreOptions,
                            allowExclusion: true,
                            allowEmptySelection: true,
                            onValueChange: closureSelector(this, "genres", async (value: Record<string, "included" | "excluded">) => {
                                const offered = new Set(this.genreOptions.map((genre) => genre.id));
                                const next: Record<string, "included" | "excluded"> = {};
                                for (const [slug, state] of Object.entries(value)) {
                                    if (offered.has(slug) && (state === "included" || state === "excluded")) {
                                        next[slug] = state;
                                    }
                                }
                                this.selectedGenres = next;
                                this.reloadForm();
                            }),
                        }),
                    ],
                ),
            );
        } else {
            sections.push(
                Section({ id: "genres", header: "Genres" }, [
                    LabelRow("genresUnavailable", {
                        title: "Genre filter unavailable",
                        subtitle: "The genre list could not be loaded. Other filters and title search still work.",
                    }),
                ]),
            );
        }

        sections.push(
            Section({ id: "status", header: "Status" }, [
                SelectRow("status", {
                    title: "Status",
                    layout: "list",
                    value: [this.status],
                    items: [{ id: "", title: "Any" }, ...STATUS_OPTIONS],
                    minItemCount: 1,
                    maxItemCount: 1,
                    onValueChange: closureSelector(this, "status", async (value: string[]) => {
                        this.status = value[0] ?? "";
                    }),
                }),
            ]),
        );

        sections.push(
            Section({ id: "type", header: "Origin" }, [
                SelectRow("type", {
                    title: "Origin",
                    layout: "list",
                    value: [this.type],
                    items: [{ id: "", title: "Any" }, ...TYPE_OPTIONS],
                    minItemCount: 1,
                    maxItemCount: 1,
                    onValueChange: closureSelector(this, "type", async (value: string[]) => {
                        this.type = value[0] ?? "";
                    }),
                }),
            ]),
        );

        sections.push(
            Section(
                { id: "author", header: "Author", footer: "Leave blank to search every author." },
                [
                    InputRow("author", {
                        title: "Author",
                        value: this.author,
                        onValueChange: closureSelector(this, "author", async (value: string) => {
                            this.author = value;
                        }),
                    }),
                ],
            ),
        );

        sections.push(
            Section(
                {
                    id: "length",
                    header: "Chapter count",
                    footer: "Whole numbers only. If the minimum is above the maximum they are swapped.",
                },
                [
                    InputRow("minChapters", {
                        title: "Minimum chapters",
                        value: this.minChapters,
                        onValueChange: closureSelector(this, "minChapters", async (value: string) => {
                            this.minChapters = value;
                        }),
                    }),
                    InputRow("maxChapters", {
                        title: "Maximum chapters",
                        value: this.maxChapters,
                        onValueChange: closureSelector(this, "maxChapters", async (value: string) => {
                            this.maxChapters = value;
                        }),
                    }),
                ],
            ),
        );

        return sections;
    }

    override getSearchQueryMetadata(): Metadata {
        let minimum = parseChapterLimit(this.minChapters);
        let maximum = parseChapterLimit(this.maxChapters);
        if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
            [minimum, maximum] = [maximum, minimum];
        }

        const metadata: NovelBuddySearchMetadata = {};
        if (Object.keys(this.selectedGenres).length > 0) metadata.genres = { ...this.selectedGenres };
        if (this.status !== "") metadata.status = this.status;
        if (this.type !== "") metadata.type = this.type;
        const author = this.author.trim();
        if (author !== "") metadata.author = author;
        if (minimum !== undefined) metadata.minChapters = minimum;
        if (maximum !== undefined) metadata.maxChapters = maximum;
        return metadata;
    }
}
