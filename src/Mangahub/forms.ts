/**
 * Mangahub advanced search form (0.9 replacement for 0.8 getSearchTags).
 *
 * The 0.8 extension exposed a single tag section called "genres"; the 0.9 form
 * API renders that as one SelectRow with an "Any" option plus every genre
 * (id = genre slug, title = genre title), single selection.
 */

import { AdvancedSearchForm, Section, SelectRow } from "@paperback/types";
import type { FormSectionElement, Metadata, SearchQuery } from "@paperback/types";
import type { MangahubGenre } from "./models";
import { readSearchMetadata } from "./parsers";

export class MangahubSearchForm extends AdvancedSearchForm {
  private readonly genres: MangahubGenre[];
  private genre: string;

  constructor(genres: MangahubGenre[], query: SearchQuery<Metadata>) {
    super();
    this.genres = genres;
    this.genre = readSearchMetadata(query.metadata).genre ?? "";
  }

  override getSections(): FormSectionElement<unknown>[] {
    const items = [
      { id: "", title: "Any" },
      ...this.genres.map((genre) => ({ id: genre.id, title: genre.title })),
    ];
    return [
      Section("filters", [
        SelectRow("genre", {
          title: "Genre",
          value: [this.genre],
          items,
          minItemCount: 1,
          maxItemCount: 1,
          layout: "list",
          onValueChange: Application.Selector(this as MangahubSearchForm, "setGenre"),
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
