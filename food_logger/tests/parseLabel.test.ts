import { describe, expect, it } from "vitest";
import { parseIngredientsText } from "@/lib/ingredients/parseLabel";

/**
 * The strings below are the shapes real UK/EU labels actually take. The
 * expensive failure here is a dropped additive: the whole reason for scanning a
 * barcode is to capture the ingredients a person would never think to type, so
 * a splitter that quietly loses "E471" has failed at its only job.
 */
describe("parseIngredientsText", () => {
  it("splits a plain comma-separated list", () => {
    const { ingredients } = parseIngredientsText("Water, Sugar, Salt");
    expect(ingredients).toEqual(["Water", "Sugar", "Salt"]);
  });

  it("ignores a leading 'Ingredients:' label", () => {
    const { ingredients } = parseIngredientsText("Ingredients: Oats, Milk");
    expect(ingredients).toEqual(["Oats", "Milk"]);
  });

  it("does not split on commas inside brackets", () => {
    const { ingredients } = parseIngredientsText(
      "Wheat Flour (Wheat Flour, Calcium Carbonate, Iron), Water",
    );
    // The parent survives as its own entry...
    expect(ingredients).toContain("Wheat Flour");
    expect(ingredients).toContain("Water");
    // ...and so do the parts, which is where the additives live.
    expect(ingredients).toContain("Calcium Carbonate");
    expect(ingredients).toContain("Iron");
  });

  it("keeps additives, including E-numbers", () => {
    const { ingredients } = parseIngredientsText("Palm Oil, Emulsifier (E471), Salt");
    expect(ingredients).toContain("Emulsifier");
    expect(ingredients).toContain("E471");
  });

  it("handles two levels of nesting", () => {
    const { ingredients } = parseIngredientsText(
      "Filling (Chocolate (Cocoa Mass, Sugar, Soy Lecithin), Cream), Pastry",
    );
    for (const expected of ["Filling", "Chocolate", "Cocoa Mass", "Sugar", "Soy Lecithin", "Cream", "Pastry"]) {
      expect(ingredients).toContain(expected);
    }
  });

  it("strips percentages without losing the ingredient", () => {
    const { ingredients } = parseIngredientsText("Tomatoes 62%, Onion 4.5%, Basil");
    expect(ingredients).toEqual(["Tomatoes", "Onion", "Basil"]);
  });

  it("pulls allergens out of a Contains statement instead of logging them as food", () => {
    const { ingredients, contains } = parseIngredientsText(
      "Wheat Flour, Butter, Sugar. Contains: Wheat, Milk.",
    );
    expect(contains).toContain("wheat");
    expect(contains).toContain("milk");
    // The advisory sentence must not become an ingredient of its own.
    expect(ingredients.some((i) => i.toLowerCase().startsWith("contains"))).toBe(false);
  });

  it("treats a 'may contain' warning as an allergen note, not an ingredient", () => {
    const { ingredients, contains } = parseIngredientsText("Oats, Raisins. May contain nuts");
    expect(ingredients).toEqual(["Oats", "Raisins"]);
    expect(contains).toContain("nuts");
  });

  it("splits an allergen statement joined by 'and'", () => {
    const { contains } = parseIngredientsText("Flour. Contains: wheat and milk");
    expect(contains).toContain("wheat");
    expect(contains).toContain("milk");
  });

  it("does not collapse the list when a closing bracket is misread", () => {
    // OCR drops characters. An unbalanced bracket used to send the depth
    // counter negative, after which every later comma looked nested and the
    // whole label became one entry.
    const { ingredients } = parseIngredientsText("Water, Sugar), Salt, Yeast");
    expect(ingredients.length).toBeGreaterThan(2);
    expect(ingredients).toContain("Salt");
    expect(ingredients).toContain("Yeast");
  });

  it("keeps an unclosed bracket's contents rather than dropping them", () => {
    const { ingredients } = parseIngredientsText("Chocolate (Cocoa Mass, Sugar");
    expect(ingredients).toContain("Chocolate");
    expect(ingredients).toContain("Cocoa Mass");
    expect(ingredients).toContain("Sugar");
  });

  it("de-duplicates repeats, case-insensitively", () => {
    // "Wheat Flour (Wheat Flour, ...)" is extremely common on bread labels.
    const { ingredients } = parseIngredientsText("Wheat Flour (wheat flour, Iron), WHEAT FLOUR");
    expect(ingredients.filter((i) => i.toLowerCase() === "wheat flour")).toHaveLength(1);
  });

  it("drops regulatory noise", () => {
    const { ingredients } = parseIngredientsText("Milk, Of which sugars 4.7g, Cream");
    expect(ingredients).toEqual(["Milk", "Cream"]);
  });

  it("returns empty for absent or blank input rather than throwing", () => {
    expect(parseIngredientsText(null)).toEqual({ ingredients: [], contains: [] });
    expect(parseIngredientsText("")).toEqual({ ingredients: [], contains: [] });
    expect(parseIngredientsText("   ")).toEqual({ ingredients: [], contains: [] });
  });

  it("handles semicolons, which some labels use instead of commas", () => {
    const { ingredients } = parseIngredientsText("Water; Sugar; Salt");
    expect(ingredients).toEqual(["Water", "Sugar", "Salt"]);
  });
});
