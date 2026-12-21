import { describe, expect, it } from "vitest";
import { placeInText } from "@/lib/place-names";

describe("place names in a sentence", () => {
  it("adds 'the' only where English needs it", () => {
    for (const [name, text] of [
      ["Kenya", "Kenya"], ["Philippines", "the Philippines"], ["United States", "the United States"],
      ["Democratic Republic of the Congo", "the Democratic Republic of the Congo"], ["Republic of Korea", "the Republic of Korea"],
      ["Solomon Islands", "the Solomon Islands"], ["Caribbean", "the Caribbean"], ["Middle East and North Africa", "the Middle East and North Africa"],
      ["Latin America and the Caribbean", "Latin America and the Caribbean"], ["Africa", "Africa"], ["Sudan", "Sudan"], ["Czechia", "Czechia"],
    ]) expect(placeInText(name)).toBe(text);
  });
});
