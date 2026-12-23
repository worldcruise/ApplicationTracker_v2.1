import { LocalError, ensure } from "../../extension/src/core/storage/database.ts";
import {
  date,
  exact,
  object,
  strings,
} from "../../extension/src/core/storage/validation.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertLocalError(action: () => void, code: string) {
  try {
    action();
  } catch (error) {
    assert(error instanceof LocalError, "Expected LocalError");
    assert(error.code === code, `Expected ${code}, got ${error.code}`);
    return;
  }
  throw new Error("Expected an exception");
}

Deno.test("database ensure accepts valid conditions", () => {
  ensure(true, "FAILED");
});

Deno.test("database ensure throws standardized errors", () => {
  assertLocalError(() => ensure(false, "BAD_HISTORY"), "BAD_HISTORY");
});

Deno.test("object accepts only non-null non-array objects", () => {
  assert(object({ company: "Google" }), "Expected object");
  assert(!object(null), "Null must be rejected");
  assert(!object([]), "Array must be rejected");
  assert(!object("text"), "String must be rejected");
});

Deno.test("strings validates required own string properties", () => {
  assert(
    strings({ company: "Google", role: "Engineer" }, "company role"),
    "Valid strings rejected",
  );

  assert(
    !strings({ company: "Google" }, "company role"),
    "Missing property accepted",
  );

  assert(
    !strings({ company: 123 }, "company"),
    "Non-string property accepted",
  );

  const inherited = Object.create({ company: "Google" });
  assert(!strings(inherited, "company"), "Inherited property accepted");
});

Deno.test("exact validates the complete property set", () => {
  assert(exact({ company: "Google", role: "Engineer" }, "company role"),
    "Exact object rejected");

  assert(!exact({ company: "Google" }, "company role"),
    "Missing property accepted");

  assert(!exact({ company: "Google", role: "Engineer", id: "1" }, "company role"),
    "Additional property accepted");

  assert(!exact({ company: "Google" }, "company company"),
    "Duplicate expected property accepted");
});

Deno.test("date accepts valid ISO timestamps", () => {
  assert(date("2026-12-23T08:18:05Z"), "UTC timestamp rejected");
  assert(date("2026-12-23T08:18:05.123Z"), "Fraction rejected");
  assert(date("2026-12-23T08:18:05-05:00"), "Timezone offset rejected");
  assert(date("2024-02-29T12:00:00Z"), "Valid leap day rejected");
});

Deno.test("date rejects invalid timestamps", () => {
  assert(!date("2025-02-29T12:00:00Z"), "Invalid leap day accepted");
  assert(!date("2026-13-01T00:00:00Z"), "Invalid month accepted");
  assert(!date("2026-12-23T25:00:00Z"), "Invalid hour accepted");
  assert(!date("2026-12-23T08:18:05"), "Missing timezone accepted");
  assert(!date("not-a-date"), "Invalid date accepted");
});
