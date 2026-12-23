const LEGAL_SUFFIXES = new Set([
  "llc",
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "ltd",
  "limited",
  "plc",
  "gmbh",
]);

const PUNCTUATION_AND_SPACE = /[\p{P}\s]+/gu;

/**
 * Produces a deterministic company comparison key.
 *
 * Must remain behaviorally aligned with:
 * private.normalize_company_name(text)
 *
 * Original company display names must be preserved separately.
 */
export function companyKey(company: string): string {
  if (typeof company !== "string") {
    throw new TypeError("Company name must be a string.");
  }

  const normalized = company
    .normalize("NFKC")
    .toLocaleLowerCase("und")
    .replace(PUNCTUATION_AND_SPACE, " ")
    .trim();

  if (!normalized) {
    return "";
  }

  const tokens = normalized.split(" ");

  // Remove complete legal suffix tokens from the end only.
  // L.L.C. becomes "l l c" after punctuation normalization.
  while (tokens.length > 0) {
    if (
      tokens.length >= 3 &&
      tokens.slice(-3).join(" ") === "l l c"
    ) {
      tokens.splice(-3);
      continue;
    }

    const last = tokens[tokens.length - 1];

    if (LEGAL_SUFFIXES.has(last)) {
      tokens.pop();
      continue;
    }

    break;
  }

  return tokens.join(" ");
}
