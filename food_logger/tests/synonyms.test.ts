import { describe, expect, it } from "vitest";
import { displayName, normalizeIngredient } from "@/lib/ingredients/normalize";
import { allSynonyms, displayForCanonical } from "@/lib/ingredients/synonyms";

/**
 * The failure these guard against is quiet and expensive: one food stored under
 * three names has a third of its true exposure count in every calculation, so a
 * real signal is split into three too weak to notice.
 */
describe("ingredient synonyms", () => {
  it("collapses the chemical, numeric and label spellings of one vitamin", () => {
    const forms = ["Niacin", "nicotinamide", "Vitamin B3", "nicotinic acid"];
    const keys = new Set(forms.map((f) => normalizeIngredient(f)));
    expect(keys.size).toBe(1);
    expect([...keys][0]).toBe("vitamin b3");
  });

  it("collapses the parenthesised label form", () => {
    // Real labels print "Riboflavin (B2)" and "Thiamin (B1)".
    expect(normalizeIngredient("Riboflavin (B2)")).toBe(normalizeIngredient("Vitamin B2"));
    expect(normalizeIngredient("Thiamin (B1)")).toBe(normalizeIngredient("thiamin hydrochloride"));
  });

  it("collapses the Latin and everyday names", () => {
    expect(normalizeIngredient("pteroylmonoglutamic acid")).toBe(normalizeIngredient("Folic Acid"));
    expect(normalizeIngredient("cholecalciferol")).toBe(normalizeIngredient("vitamin D"));
    expect(normalizeIngredient("cyanocobalamin")).toBe(normalizeIngredient("Vitamin B12"));
  });

  it("handles a name carrying a non-Latin character", () => {
    // "DL-α-tocopheryl acetate" appears verbatim on real packaging.
    expect(normalizeIngredient("DL-α-tocopheryl acetate")).toBe("vitamin e");
    expect(normalizeIngredient("Vitamin E (Tocopherols)")).toBe("vitamin e");
  });

  it("collapses salt names to the word people use", () => {
    expect(normalizeIngredient("sodium chloride")).toBe(normalizeIngredient("Salt"));
    expect(normalizeIngredient("ferrous lactate")).toBe(normalizeIngredient("Iron"));
  });

  it("collapses American and British spellings", () => {
    expect(normalizeIngredient("Natural Flavors")).toBe(normalizeIngredient("flavourings"));
    expect(normalizeIngredient("color")).toBe(normalizeIngredient("colour"));
    expect(normalizeIngredient("eggplant")).toBe(normalizeIngredient("aubergine"));
    expect(normalizeIngredient("cilantro")).toBe(normalizeIngredient("coriander"));
  });

  it("shows the everyday name, not the one off the packet", () => {
    expect(displayName("pteroylmonoglutamic acid")).toBe("Folic acid");
    expect(displayName("DL-α-tocopheryl acetate")).toBe("Vitamin E");
    expect(displayName("sodium chloride")).toBe("Salt");
  });

  it("leaves ordinary foods completely alone", () => {
    // The map must never reach beyond the synonyms it declares.
    expect(normalizeIngredient("chicken")).toBe("chicken");
    expect(normalizeIngredient("sweet potato")).toBe("sweet potato");
    expect(displayName("Chicken breast")).toBe("Chicken breast");
  });

  /**
   * Every canonical key has to be a key the normalizer can actually produce.
   * Deriving them from the display name silently broke this: "Bicarbonate of
   * soda" loses its stopword and normalizes to "bicarbonate soda", so a derived
   * key would have been unreachable and the alias would have pointed at nothing.
   */
  it("has canonical keys that survive normalization", () => {
    for (const { canonical } of allSynonyms()) {
      expect(normalizeIngredient(canonical)).toBe(canonical);
    }
  });

  it("has a display name for every canonical key", () => {
    for (const { canonical } of allSynonyms()) {
      expect(displayForCanonical(canonical)).toBeTruthy();
    }
  });

  it("maps every alias to something, and never to itself", () => {
    for (const { from, canonical } of allSynonyms()) {
      expect(from).not.toBe(canonical);
      expect(normalizeIngredient(from)).toBe(canonical);
    }
  });
});
