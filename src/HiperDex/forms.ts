/**
 * HiperDex advanced search form (0.9 replacement for 0.8 getSearchTags).
 *
 * Mirrors the filters the site's own catalogue page sends to search.query:
 * genres (multi-select, names resolved from search.genres), type, status,
 * content rating and release year. The genre list is fetched by main.ts and
 * cached in Application state, so opening the form again costs no request.
 */

import { AdvancedSearchForm, InputRow, LabelRow, Section, SelectRow } from "@paperback/types";
import type { FormSectionElement, Metadata, SearchQuery } from "@paperback/types";
import {
  CONTENT_RATING_OPTIONS,
  STATUS_OPTIONS,
  TYPE_OPTIONS,
  type HiperDexGenre,
} from "./models";
import { readSearchMetadata } from "./parsers";

function oneOf(value: string | undefined): string[] {
  return value !== undefined && value !== "" ? [value] : [];
}

export class HiperDexSearchForm extends AdvancedSearchForm {
  private readonly genres: HiperDexGenre[];
  private selectedGenres: string[];
  private type: string[];
  private status: string[];
  private contentRating: string[];
  private year: string;

  constructor(genres: HiperDexGenre[], query: SearchQuery<Metadata>) {
    super();
    this.genres = genres;

    const metadata = readSearchMetadata(query.metadata);
    // A selected id that is not in the live genre list would fail SelectRow's
    // validation and take the whole form with it, so drop unknown ids.
    const available = new Set(genres.map((genre) => genre.id));
    this.selectedGenres = (metadata.genres ?? []).filter((id) => available.has(id));
    this.type = oneOf(metadata.type);
    this.status = oneOf(metadata.status);
    this.contentRating = oneOf(metadata.contentRating);
    this.year = typeof metadata.year === "number" ? String(metadata.year) : "";
  }

  override getSections(): FormSectionElement<unknown>[] {
    const genreItems = this.genres.map((genre) => ({ id: genre.id, title: genre.title }));
    const sections: FormSectionElement<unknown>[] = [];

    if (genreItems.length > 0) {
      sections.push(
        Section(
          {
            id: "genres",
            header: "Genres",
            // Verified against the API: asking for two genres returns more rows
            // than asking for one, so the filter widens rather than narrows.
            footer: "Titles match any selected genre, so adding genres widens the results.",
          },
          [
            SelectRow("genres", {
              title: "Genres",
              layout: "flow",
              value: this.selectedGenres,
              items: genreItems,
              minItemCount: 0,
              maxItemCount: Math.max(genreItems.length, 1),
              onValueChange: Application.Selector(this as HiperDexSearchForm, "setGenres"),
            }),
          ],
        ),
      );
    } else {
      // NOTE: without the live genre list the form still offers every other
      // filter and title search keeps working, so it degrades instead of failing.
      sections.push(
        Section({ id: "genres", header: "Genres" }, [
          LabelRow("genresUnavailable", {
            title: "Genre filter unavailable",
            subtitle: "The site's genre list could not be loaded; title search still works.",
          }),
        ]),
      );
    }

    sections.push(
      Section({ id: "attributes", header: "Attributes" }, [
        SelectRow("type", {
          title: "Type",
          layout: "list",
          value: this.type,
          items: TYPE_OPTIONS,
          minItemCount: 0,
          maxItemCount: 1,
          onValueChange: Application.Selector(this as HiperDexSearchForm, "setType"),
        }),
        SelectRow("status", {
          title: "Status",
          layout: "list",
          value: this.status,
          items: STATUS_OPTIONS,
          minItemCount: 0,
          maxItemCount: 1,
          onValueChange: Application.Selector(this as HiperDexSearchForm, "setStatus"),
        }),
        SelectRow("contentRating", {
          title: "Content rating",
          layout: "list",
          value: this.contentRating,
          items: CONTENT_RATING_OPTIONS,
          minItemCount: 0,
          maxItemCount: 1,
          onValueChange: Application.Selector(this as HiperDexSearchForm, "setContentRating"),
        }),
      ]),
    );

    sections.push(
      Section({ id: "year", header: "Year", footer: "Leave empty to search every year." }, [
        InputRow("year", {
          title: "Release year",
          value: this.year,
          onValueChange: Application.Selector(this as HiperDexSearchForm, "setYear"),
        }),
      ]),
    );

    return sections;
  }

  async setGenres(value: string[]): Promise<void> {
    this.selectedGenres = [...value];
  }

  async setType(value: string[]): Promise<void> {
    this.type = value.slice(0, 1);
  }

  async setStatus(value: string[]): Promise<void> {
    this.status = value.slice(0, 1);
  }

  async setContentRating(value: string[]): Promise<void> {
    this.contentRating = value.slice(0, 1);
  }

  async setYear(value: string): Promise<void> {
    this.year = value;
  }

  override getSearchQueryMetadata(): Metadata {
    const year = Number.parseInt(this.year.trim(), 10);
    // Only defined keys cross the bridge: the API rejects a null/undefined filter
    // entry outright (see .recon/API-CONTRACT.md section 2.5).
    return {
      ...(this.selectedGenres.length > 0 ? { genres: [...this.selectedGenres] } : {}),
      ...(this.type[0] ? { type: this.type[0] } : {}),
      ...(this.status[0] ? { status: this.status[0] } : {}),
      ...(this.contentRating[0] ? { contentRating: this.contentRating[0] } : {}),
      ...(Number.isFinite(year) && year >= 1900 && year <= 2100 ? { year } : {}),
    };
  }
}
