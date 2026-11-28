import { AdvancedSearchForm, Section, SelectRow } from "@paperback/types";
import type { Metadata, SearchQuery } from "@paperback/types";
import { readSearchMetadata, type MadaraDexGenre } from "./models";

/**
 * Native 0.9 replacement for 0.8's getSearchTags(): the index genre filter becomes the
 * single "Genre" row of an AdvancedSearchForm, cached in application state by main.ts.
 *
 * NOTE: ids are the numeric WordPress term ids used by `genre_state[<id>]=include`;
 * display titles come from the site's own filter form.
 */
export class MadaraDexSearchForm extends AdvancedSearchForm {
  private readonly genres: MadaraDexGenre[];
  private genre: string;

  constructor(genres: readonly MadaraDexGenre[], query: SearchQuery<Metadata>) {
    super();
    this.genres = [...genres];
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
          onValueChange: Application.Selector(this as MadaraDexSearchForm, "setGenre"),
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
