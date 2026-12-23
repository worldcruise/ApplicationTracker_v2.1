import { companyKey } from "../../extension/src/core/company-normalizer/index.ts";

function assertEquals(
  actual: string,
  expected: string,
  input: string,
) {
  if (actual !== expected) {
    throw new Error(
      `"${input}" produced "${actual}", expected "${expected}"`,
    );
  }
}

Deno.test("companyKey matches PostgreSQL normalization fixtures", () => {
  const cases: Array<[string, string]> = [
    ["Google LLC", "google"],
    ["Google, Inc.", "google"],
    ["GOOGLE", "google"],
    ["Microsoft Corporation", "microsoft"],
    ["Microsoft Corp.", "microsoft"],
    ["  Google L.L.C.  ", "google"],
    ["Google Incorporated", "google"],
    ["Google Company", "google"],
    ["Google Co., Ltd.", "google"],
    ["Google Limited", "google"],
    ["Google PLC", "google"],
    ["Google GmbH", "google"],
    ["ＡＣＭＥ，ＩＮＣ．", "acme"],
    ["École—Bleue, S.A.", "école bleue s a"],
    ["\tA.B   Research\nLab  LLC", "a b research lab"],
    ["Co Design LLC", "co design"],
    ["LLC Business", "llc business"],
    ["Costco", "costco"],
    ["Alphabet", "alphabet"],
    ["Google Cloud", "google cloud"],
    ["...    ", ""],
    ["LLC", ""],
  ];

  for (const [input, expected] of cases) {
    assertEquals(companyKey(input), expected, input);
  }
});

Deno.test("companyKey removes suffixes only from the end", () => {
  const cases: Array<[string, string]> = [
    ["Acme Holdings Inc.", "acme holdings"],
    ["Inc Holdings", "inc holdings"],
    ["Acme Inc Holdings", "acme inc holdings"],
    ["Google Company Holdings", "google company holdings"],
    ["Acme Co Ltd", "acme"],
  ];

  for (const [input, expected] of cases) {
    assertEquals(companyKey(input), expected, input);
  }
});

Deno.test("companyKey preserves distinct company identities", () => {
  assertEquals(companyKey("Google"), "google", "Google");
  assertEquals(companyKey("Alphabet"), "alphabet", "Alphabet");

  if (companyKey("Google") === companyKey("Alphabet")) {
    throw new Error("Google and Alphabet must remain distinct.");
  }
});

Deno.test("companyKey rejects non-string input", () => {
  let rejected = false;

  try {
    companyKey(null as unknown as string);
  } catch (error) {
    rejected = error instanceof TypeError;
  }

  if (!rejected) {
    throw new Error("Non-string company input was not rejected.");
  }
});
