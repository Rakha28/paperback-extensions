import { AdvancedSearchForm, Section, SelectRow } from "@paperback/types";
import type { Metadata, SearchQuery } from "@paperback/types";
import { readSearchMetadata, type McReaderGenre } from "./models";

/**
 * Native 0.9 replacement for 0.8 getSearchTags(): the genre list became the single "Genre" filter
 * of an AdvancedSearchForm.
 */
export class McReaderSearchForm extends AdvancedSearchForm {
    private readonly genres: McReaderGenre[];
    private genre: string;

    constructor(genres: McReaderGenre[], query: SearchQuery<Metadata>) {
        super();
        this.genres = genres;
        this.genre = readSearchMetadata(query.metadata).genre ?? "";
    }

    override getSections() {
        return [
            Section("filters", [
                SelectRow("genre", {
                    title: "Genre",
                    value: [this.genre],
                    items: [{ id: "", title: "Any" }, ...this.genres],
                    minItemCount: 1,
                    maxItemCount: 1,
                    layout: "list",
                    onValueChange: Application.Selector(this as McReaderSearchForm, "setGenre"),
                }),
            ]),
        ];
    }

    async setGenre(value: string[]): Promise<void> {
        this.genre = value[0] ?? "";
    }

    override getSearchQueryMetadata(): Metadata {
        return { genre: this.genre };
    }
}
