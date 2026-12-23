import { webUrl } from "../../extension/src/modules/job-extractor/job-normalizer.ts";

Deno.test("webUrl accepts valid HTTP and HTTPS URLs", () => {
  const valid = [
    "https://example.com",
    "HTTP://example.com",
    "https://münchen.example/jobs",
    "https://[::1]:8080/a",
    "https://example.com/jobs/123?source=linkedin",
    "http://localhost:3000/jobs",
    "https://127.0.0.1:8080/",
  ];

  for (const value of valid) {
    if (!webUrl(value)) {
      throw new Error(`Valid URL rejected: ${value}`);
    }
  }
});

Deno.test("webUrl rejects malformed and unsupported URLs", () => {
  const invalid: unknown[] = [
    null,
    123,
    "/relative",
    "file:///tmp",
    "ftp://example.org",
    "javascript:alert(1)",
    "https:",
    "https:///path",
    "https://:443",
    "https://bad host",
    "https://a..b",
    "https://-a.example",
    "https://[invalid]",
    "https://host:99999",
    "https://example.org/%zz",
    "http://foo\\bar",
    "https://example.org/path with spaces",
    "https://example.org/<script>",
  ];

  for (const value of invalid) {
    if (webUrl(value)) {
      throw new Error(`Invalid URL accepted: ${String(value)}`);
    }
  }
});

Deno.test("webUrl rejects embedded credentials", () => {
  const invalid = [
    "https://user@example.com",
    "https://user:password@example.com",
    "http://admin:secret@example.org/path",
  ];

  for (const value of invalid) {
    if (webUrl(value)) {
      throw new Error(`URL with credentials accepted: ${value}`);
    }
  }
});
