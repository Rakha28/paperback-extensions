import { AdvancedSearchForm, Section, SelectRow, closureSelector } from "@paperback/types";
import type { Metadata, SearchQuery } from "@paperback/types";
import { readSearchMetadata, type McReaderFilterOptions } from "./models";

/**
 * Native 0.9 replacement for 0.8 getSearchTags(): the site's browse form became the filter rows
 * of an AdvancedSearchForm (multi-genre include, status, type). The settings form holds the
 * "Safe Mode" toggle because it applies to every request, not just a new search.
 */
export class McReaderSearchForm extends AdvancedSearchForm {
    private readonly options: McReaderFilterOptions;
    private selected: string[];
    private status: string;
    private type: string;

    constructor(options: McReaderFilterOptions, query: SearchQuery<Metadata>) {
        super();
        this.options = options;

        const metadata = readSearchMetadata(query.metadata);
        const initial = metadata.genres ?? (metadata.genre !== undefined ? [metadata.genre] : []);
        // Only slugs the form offers: an unknown slug makes the site's filter return nothing.
        this.selected = initial.filter((id) => options.genres.some((genre) => genre.id === id));
        this.status = metadata.status ?? "";
        this.type = metadata.type ?? "";
    }

    override getSections() {
        const sections = [];

        if (this.options.genres.length > 0) {
            sections.push(
                Section(
                    {
                        id: "genres",
                        header: "Genres",
                        footer: "Titles match any selected genre, so adding genres widens the results.",
                    },
                    [
                        SelectRow("genres", {
                            title: "Genres",
                            layout: "flow",
                            value: this.selected,
                            items: this.options.genres,
                            minItemCount: 0,
                            maxItemCount: this.options.genres.length,
                            onValueChange: closureSelector(this, "genres", async (value: string[]) => {
                                this.selected = value;
                                this.reloadForm();
                            }),
                        }),
                    ],
                ),
            );
        }

        if (this.options.statuses.length > 0) {
            sections.push(
                Section({ id: "status", header: "Status" }, [
                    SelectRow("status", {
                        title: "Status",
                        layout: "list",
                        value: this.status === "" ? [] : [this.status],
                        items: this.options.statuses,
                        minItemCount: 0,
                        maxItemCount: 1,
                        onValueChange: closureSelector(this, "status", async (value: string[]) => {
                            this.status = value[0] ?? "";
                        }),
                    }),
                ]),
            );
        }

        if (this.options.types.length > 0) {
            sections.push(
                Section({ id: "type", header: "Type" }, [
                    SelectRow("type", {
                        title: "Type",
                        layout: "list",
                        value: this.type === "" ? [] : [this.type],
                        items: this.options.types,
                        minItemCount: 0,
                        maxItemCount: 1,
                        onValueChange: closureSelector(this, "type", async (value: string[]) => {
                            this.type = value[0] ?? "";
                        }),
                    }),
                ]),
            );
        }

        return sections;
    }

    override getSearchQueryMetadata(): Metadata {
        return {
            ...(this.selected.length > 0 ? { genres: this.selected } : {}),
            ...(this.status !== "" ? { status: this.status } : {}),
            ...(this.type !== "" ? { type: this.type } : {}),
        };
    }
}
