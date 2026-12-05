/**
 * Mangahub advanced search form.
 *
 * The 0.8 source exposed one tag section ("genres") and 0.9 renders that as a
 * single-select row. The site's `search` resolver accepts more (confirmed by
 * kitty-extensions-0.9): a comma-joined list of genres that it ORs together, and
 * hideNSFW / hideYaoi / hideLicensed flags. Both are exposed here; the metadata
 * they write is read by getSearchResults.
 */

import {
  AdvancedSearchForm,
  Section,
  SelectRow,
  ToggleRow,
  closureSelector,
} from "@paperback/types";
import type { FormSectionElement, Metadata, SearchQuery } from "@paperback/types";
import type { MangahubGenre } from "./models";
import { readSearchMetadata } from "./parsers";

export class MangahubSearchForm extends AdvancedSearchForm {
  private readonly genres: MangahubGenre[];
  private selected: string[];
  private hideNSFW: boolean;
  private hideYaoi: boolean;
  private hideLicensed: boolean;

  constructor(genres: MangahubGenre[], query: SearchQuery<Metadata>) {
    super();
    this.genres = genres;

    const metadata = readSearchMetadata(query.metadata);
    const initial = metadata.genres ?? (metadata.genre !== undefined ? [metadata.genre] : []);
    // Only slugs the form offers: an unknown slug makes the resolver throw.
    this.selected = initial.filter((id) => genres.some((genre) => genre.id === id));
    this.hideNSFW = metadata.hideNSFW === true;
    this.hideYaoi = metadata.hideYaoi === true;
    this.hideLicensed = metadata.hideLicensed === true;
  }

  override getSections(): FormSectionElement<unknown>[] {
    const sections: FormSectionElement<unknown>[] = [];

    if (this.genres.length > 0) {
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
              items: this.genres.map((genre) => ({ id: genre.id, title: genre.title })),
              minItemCount: 0,
              maxItemCount: this.genres.length,
              onValueChange: closureSelector(this, "genres", async (value: string[]) => {
                this.selected = value;
                this.reloadForm();
              }),
            }),
          ],
        ),
      );
    }

    sections.push(
      Section({ id: "exclude", header: "Exclude" }, [
        ToggleRow("hideNSFW", {
          title: "Hide NSFW",
          subtitle: "Drop titles the site marks as pornographic.",
          value: this.hideNSFW,
          onValueChange: closureSelector(this, "hideNSFW", async (value: boolean) => {
            this.hideNSFW = value;
          }),
        }),
        ToggleRow("hideYaoi", {
          title: "Hide Yaoi",
          value: this.hideYaoi,
          onValueChange: closureSelector(this, "hideYaoi", async (value: boolean) => {
            this.hideYaoi = value;
          }),
        }),
        ToggleRow("hideLicensed", {
          title: "Hide licensed",
          subtitle: "Licensed titles often have no readable chapters.",
          value: this.hideLicensed,
          onValueChange: closureSelector(this, "hideLicensed", async (value: boolean) => {
            this.hideLicensed = value;
          }),
        }),
      ]),
    );

    return sections;
  }

  override getSearchQueryMetadata(): Metadata {
    return {
      ...(this.selected.length > 0 ? { genres: this.selected } : {}),
      ...(this.hideNSFW ? { hideNSFW: true } : {}),
      ...(this.hideYaoi ? { hideYaoi: true } : {}),
      ...(this.hideLicensed ? { hideLicensed: true } : {}),
    };
  }
}
