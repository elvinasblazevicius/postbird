/**
 * How a country or region is named in running text: "Kenya", "the Philippines", "the Middle East".
 * Names that take "the": plurals (Islands, Maldives, Netherlands), the Republics and Kingdoms, and
 * regions named after a sea or area (the Caribbean, the Pacific, the Middle East).
 */
const NEEDS_THE = /^(United |Democratic |Central African Republic|Dominican Republic|Republic of |Holy See|Bahamas|Gambia|Comoros|Maldives|Netherlands|Philippines|Seychelles|Middle East|Caribbean|Pacific)|\bIslands$/;

/** The place name with "the" in front where English needs it. */
export function placeInText(name: string): string {
  return NEEDS_THE.test(name) ? `the ${name}` : name;
}
