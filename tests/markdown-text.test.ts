import { describe, expect, it } from "vitest";
import { countOccurrences, locateVisibleText, visibleText, withoutWhitespace } from "../src/markdown-text";

describe("visibleText", () => {
  it("strips bold and italic", () => {
    expect(visibleText("cut **prices** hard")).toBe("cut prices hard");
    expect(visibleText("a *very* nice _idea_")).toBe("a very nice idea");
  });

  it("strips strikethrough, highlight and code", () => {
    expect(visibleText("~~old~~ ==new== `code`")).toBe("old new code");
  });

  it("reduces links and wikilinks to their visible label", () => {
    expect(visibleText("see [the docs](https://x.com)")).toBe("see the docs");
    expect(visibleText("[[Note|alias]] and [[Other]]")).toBe("alias and Other");
  });

  it("leaves plain text untouched", () => {
    expect(visibleText("just plain text")).toBe("just plain text");
  });
});

describe("withoutWhitespace and locateVisibleText", () => {
  it("maps whitespace-stripped matches back to original offsets", () => {
    const rendered = "alpha  beta\ngamma";
    const { text, offsets } = withoutWhitespace(rendered);
    expect(text).toBe("alphabetagamma");
    expect(offsets[0]).toBe(0);
    expect(locateVisibleText(rendered, "betagamma", 0)).toEqual({ start: 7, end: 17 });
  });

  it("counts and selects specific occurrences", () => {
    expect(countOccurrences("ab ab ab", "ab")).toBe(3);
    expect(locateVisibleText("one two one two", "two", 1)).toEqual({ start: 12, end: 15 });
  });
});
