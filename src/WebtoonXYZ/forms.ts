import { AdvancedSearchForm, Section, SelectRow } from "@paperback/types";
import type { FormSectionElement, Metadata, SearchQuery } from "@paperback/types";
import { readSearchMetadata, type Genre } from "./models";

/**
 * Native 0.9 replacement for 0.8 getSearchTags(): the Madara advanced-search genre checkboxes
 * (.checkbox-group labels, cached in application state) become the single "Genre" filter row.
 */
export class WebtoonXYZSearchForm extends AdvancedSearchForm {
    private readonly genres: Genre[];
    private genre: string;

    constructor(genres: Genre[], query: SearchQuery<Metadata>) {
        super();
        this.genres = genres;
        this.genre = readSearchMetadata(query.metadata).genre ?? "";
    }

    override getSections(): FormSectionElement<unknown>[] {
        return [
            Section("filters", [
                SelectRow("genre", {
                    title: "Genre",
                    value: [this.genre],
                    items: [{ id: "", title: "Any" }, ...this.genres.map((genre) => ({ id: genre.id, title: genre.title }))],
                    minItemCount: 1,
                    maxItemCount: 1,
                    layout: "list",
                    onValueChange: Application.Selector(this as WebtoonXYZSearchForm, "setGenre"),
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
