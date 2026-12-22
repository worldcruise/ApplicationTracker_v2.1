const { chromium } = require("playwright-core");
const { buildSync } = require("esbuild");
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const root = path.resolve(".tmp/fe09");
fs.mkdirSync(root, { recursive: true });
const dir = fs.mkdtempSync(path.join(root, "chrome-"));
const shots = path.resolve("docs/architecture/FE-09/screenshots");
const fixtures = [
  ["Northfield", "Product Designer", "$118,000–136,000 per year"],
  ["Lumen Works", "Senior UX Researcher", ""],
  ["Pine & Birch", "Design Systems Engineer", "$140,000–160,000"],
  ["Studio Meridian", "Interaction Designer", "$105,000–125,000"],
  ["Cedar Grove", "Data Engineer", "$134,000"],
  ["Juniper", "Software Engineer", "$167,000"],
  ["Haven", "Design Lead", "$152,000"],
  ["Sage", "UX Writer", ""],
  ["Bridge & Co.", "Platform Engineer", "$164,000"],
  ["Plainview Tools", "Technical Writer", ""],
  ["Workshop", "Design Technologist", "$140,000"],
  ["Fennel", "Staff Engineer", "$177,000"],
].map(([company, role, salary], i) => ({
  id: "app-" + i,
  sourceQueueId: "source-" + i,
  company,
  role,
  salary,
  status: "applied",
  createdAt: new Date(Date.UTC(2026, 11, 21 - i, 15, 42, 18)).toISOString(),
  sourceUrl: "https://jobs.example/design/" + (720 - i),
  applicationUrl:
    i === 1
      ? "https://jobs.example/design/719"
      : "https://careers.example/jobs/" + (720 - i),
  description:
    "Design accessible tools that help people understand their finances.\n\nWork with research and engineering to prototype new flows, test them with customers and refine the design system.",
  submissionConfirmation: { provider: "greenhouse", method: "success_message" },
}));
fixtures[4].description =
  "A literal <button> with a & b.\n\n" + "Very long text. ".repeat(120);
fixtures[4].applicationUrl += "?id=" + "x".repeat(160);
const seed = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
import {LocalStore} from "./extension/src/core/storage/local-store";
import {MockApiAdapter} from "./extension/src/core/api-client/mock";
import {ApplicationClient} from "./extension/src/core/api-client/applications";
export async function queue(){
 const local=new LocalStore(()=>{});
 await local.activate("mock:jordan-lee",Date.now()+600000);
 const {queue}=local.current;
 const date=new Date().toISOString();
 const job={id:"from-queue",company:"Cascade Labs",role:"Product Strategist",salary:"",description:"Local fixture job.",
 sourceUrl:"https://source.test/102",applicationUrl:"https://job-boards.greenhouse.io/cascade/jobs/102",createdAt:date,updatedAt:date,status:"Queued"};
 await queue.create(job);await queue.update({...job,status:"Ready"});local.lock();
}
export async function switchScope(){
 const local=new LocalStore(()=>{});
 const who="mock:alternate";
 const client=owner=>new ApplicationClient(new MockApiAdapter(chrome.storage.local,chrome.storage.session,owner),()=>local.current);
 const first=client("mock:jordan-lee"),second=client(who);
 await local.activate("mock:jordan-lee",Date.now()+600000);
 const late=first.list().then(()=>"leak",e=>e.code);
 await local.activate(who,Date.now()+600000);
 const [result,other,inaccessible]=await Promise.all([late,second.list(),second.get("app-0").then(()=>"leak",e=>e.code)]);
 local.lock();
 return [result,other.map(a=>a.id),inaccessible];
}
`,
  },
  format: "iife",
  bundle: true,
  globalName: "testApi",
  write: false,
}).outputFiles[0].text;
async function test() {
  const c = await chromium.launchPersistentContext(dir, {
    channel: "chrome",
    headless: true,
    locale: "en-US",
    timezoneId: "America/New_York",
    args: ["--enable-unsafe-extension-debugging"],
    ignoreDefaultArgs: ["--disable-extensions"],
  });
  const p = await c.newPage();
  const errors = [];
  try {
    const cdp = await c.browser().newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", {
      path: path.resolve("dist/extension"),
    });
    console.log(c.browser().version(), id);
    assert.equal(id, "iakjcdcjigijdnhbillboadndieaffje");
    const panel = "chrome-extension://" + id + "/sidepanel/index.html";
    const ats = "https://job-boards.greenhouse.io/cascade/jobs/102";
    await c.route(/^https?:/, (route) => {
      if (route.request().url() !== ats || route.request().method() !== "GET")
        return route.abort();
      return route.fulfill({
        contentType: "text/html",
        body: fs.readFileSync("tests/fixtures/fe08/application.html", "utf8"),
      });
    });
    p.setDefaultTimeout(7500);
    p.on("pageerror", (e) => errors.push(e.message));
    const get = (s) => p.locator(s),
      see = (s) => get(s).first().waitFor();
    const action = (name) => get('[data-track="' + name + '"]');
    const row = (i) => get('[data-application-id="app-' + i + '"]');
    const mock = (values) =>
      p.evaluate((data) => chrome.storage.session.set(data), values);
    const call = (type, payload = {}) =>
      p.evaluate(
        ([type, payload]) =>
          chrome.runtime.sendMessage({
            protocolVersion: 1,
            requestId: crypto.randomUUID(),
            type,
            payload,
          }),
        [type, payload],
      );
    const text = (selector, copy) =>
      p.waitForFunction(
        ([s, v]) => document.querySelector(s)?.innerText.includes(v),
        [selector, copy],
      );
    const waitCount = (n) =>
      p.waitForFunction(
        (n) =>
          document.querySelectorAll(".application-row:not([hidden])").length ===
          n,
        n,
      );
    const fresh = () =>
      p.waitForSelector("#confirmed-summary:not([aria-busy])");
    const reload = async () => {
      await action("refresh").click();
      await fresh();
    };
    const shot = async (name, width = 360, height = 850) => {
      await p.setViewportSize({ width, height });
      await p.evaluate(() => {
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      await p.mouse.move(1, 1);
      await p.waitForTimeout(160);
      assert.ok(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            Array.from(
              document.querySelectorAll(
                ".application-row:not([hidden]),.tracker-fields:not([hidden]),.application-detail:not([hidden])",
              ),
            ).every(
              (n) =>
                n.getBoundingClientRect().right <= innerWidth &&
                n.scrollWidth <= n.clientWidth + 1,
            ),
        ),
        name + " overflow",
      );
      if (process.argv.includes("--screenshots")) {
        fs.mkdirSync(shots, { recursive: true });
        await p.screenshot({ path: path.join(shots, name + ".png") });
      }
    };
    await p.setViewportSize({ width: 360, height: 850 });
    await p.emulateMedia({ colorScheme: "light" });
    await p.goto(panel);
    assert.deepEqual(
      await p.evaluate(() => chrome.runtime.getManifest().host_permissions),
      ["https://mhmhxpjyyzydgcikvukz.supabase.co/*"],
    );
    assert.equal((await call("applications.list")).error.code, "ACCESS_DENIED");
    await get("[data-action=enter]").click();
    await see("nav");
    await mock({ mockHistory: "slow" });
    await p.click('nav [href="#application-tracker"]');
    await see(".tracker-loading");
    assert.equal(await get(".tracker-empty h2").count(), 0);
    await shot("loading");
    await text(".tracker-empty", "No confirmed applications");
    await shot("empty");
    await mock({ mockHistory: "501" });
    await reload();
    await text(".tracker-message", "HTTP 501");
    assert.equal(await get(".tracker-empty h2").count(), 0);
    await shot("unavailable");
    await mock({ mockHistory: "offline" });
    await action("retry").click();
    await text(".tracker-message", "reach the server");
    const history = [...fixtures.slice().reverse(), fixtures[0]];
    await mock({ mockHistory: "ok", mockApplications: history });
    await action("retry").click();
    await waitCount(12);
    assert.equal(
      await get(".application-row").first().getAttribute("data-application-id"),
      "app-0",
    );
    assert.equal(
      await get(".application-row .badge").first().innerText(),
      "Submitted",
    );
    assert.match(await row(1).innerText(), /Salary not listed/);
    assert.notEqual(
      (await call("applications.list", { userId: "mock:alternate" }))?.success,
      true,
    );
    console.log(
      "PASS authenticated gate, loading, empty, explicit HTTP 501, offline retry, duplicate collapse, newest first, salary fallback",
    );
    const search = get(".tracker-fields input"),
      filter = get(".tracker-fields select");
    for (const width of [280, 320, 360, 420, 720])
      await shot("tracker-" + width, width);
    await search.fill("  NORTHFIEld ");
    await waitCount(1);
    await row(0).waitFor();
    await search.fill("ux researcher");
    await waitCount(1);
    await row(1).waitFor();
    await filter.selectOption("applied");
    await waitCount(1);
    assert.deepEqual(await filter.locator("option").allTextContents(), [
      "All statuses",
      "Submitted",
    ]);
    await search.fill("no such company");
    await text(".tracker-empty", "No matches");
    await shot("no-matches", 320);
    await action("clear").click();
    await waitCount(12);
    assert.ok(await search.evaluate((el) => el === document.activeElement));
    await row(0).locator("button").press("Enter");
    await see('[data-application-id="app-0"] .application-links');
    const links = row(0).locator(".application-links a");
    assert.match(await links.nth(0).innerText(), /Original posting/);
    assert.match(await links.nth(1).innerText(), /Employer form/);
    assert.equal(
      await links.nth(0).getAttribute("href"),
      fixtures[0].sourceUrl,
    );
    assert.equal(
      await links.nth(1).getAttribute("href"),
      fixtures[0].applicationUrl,
    );
    assert.equal(
      await row(0).locator(".application-copy").innerText(),
      fixtures[0].description,
    );
    assert.match(
      await row(0).locator("dd").innerText(),
      /2026.*:\d{2}:18.*(EST|GMT|UTC|[+-])/,
    );
    await shot("details-360", 360, 998);
    await shot("details-720", 720, 895);
    await p.emulateMedia({ colorScheme: "dark" });
    await shot("details-dark", 420, 985);
    await p.emulateMedia({ colorScheme: "light" });
    await row(0).locator("[data-track=collapse]").click();
    assert.ok(
      await row(0)
        .locator("[data-track=toggle]")
        .evaluate((n) => n === document.activeElement),
    );
    const expand = (i) => row(i).locator("[data-track=toggle]").click();
    await expand(1);
    await row(1).locator(".application-links").waitFor();
    assert.deepEqual(
      await row(1)
        .locator(".application-links a")
        .evaluateAll((nodes) => nodes.map((n) => n.href)),
      [fixtures[1].sourceUrl, fixtures[1].applicationUrl],
    );
    await expand(1);
    await expand(4);
    await row(4).locator(".application-copy").waitFor();
    assert.equal(
      await row(4).locator(".application-copy").textContent(),
      fixtures[4].description,
    );
    assert.equal(await row(4).locator(".application-copy button").count(), 0);
    await p.setViewportSize({ width: 280, height: 780 });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await expand(4);
    console.log(
      "PASS five widths, light/dark, company and title search, status filter, no results, keyboard details, exact timestamp, independent equal links and long escaped content",
    );

    for (const [status, reason, screen] of [
      ["403", "FORBIDDEN", "expired"],
      ["401", "UNAUTHORIZED", "signed-out"],
    ]) {
      await mock({ mockDetail: status });
      const denial = await call("applications.get", { id: "app-2" });
      assert.equal(denial.error.code, reason);
      await see('[data-state="' + screen + '"]');
      assert.equal(await get(".application-row").count(), 0);
      assert.deepEqual(
        await p.evaluate(
          async () =>
            (await chrome.storage.session.get("mockApplications"))
              .mockApplications,
        ),
        history,
      );
      await mock({ mockDetail: "ok" });
      await p.click("[data-action=enter]");
      await see("nav");
      if (screen === "signed-out")
        await p.click('nav [href="#application-tracker"]');
      await waitCount(fixtures.length);
      assert.deepEqual(
        (await call("applications.get", { id: "app-2" })).data,
        fixtures[2],
      );
    }
    console.log(
      "PASS exact development origin and host permission, lease and authentication denial mask Tracker and preserve records through retry",
    );
    await mock({ mockDetail: "501" });
    await expand(2);
    await text('[data-application-id="app-2"] .application-detail', "HTTP 501");
    await mock({ mockDetail: "missing" });
    await action("retry-detail").click();
    await text(
      '[data-application-id="app-2"] .application-detail',
      "Application unavailable",
    );
    await mock({ mockDetail: "ok" });
    await action("retry-detail").click();
    await row(2).locator(".application-links").waitFor();
    await expand(2);
    await mock({ mockHistory: "offline" });
    await reload();
    await text(".tracker-message", "Showing results from");
    await waitCount(12);
    await shot("refresh-error");
    await mock({ mockHistory: "ok" });
    await action("retry").click();
    await fresh();
    await search.fill("engineer");
    await filter.selectOption("applied");
    await waitCount(5);
    await expand(8);
    await row(8).locator(".application-links").waitFor();
    await row(8)
      .locator("[data-track=toggle]")
      .evaluate((n) => {
        n.scrollIntoView({ block: "start" });
        n.focus({ preventScroll: true });
        window.activeCard = n;
      });
    const top = await p.evaluate(
      () => window.activeCard.getBoundingClientRect().top,
    );
    await mock({ mockHistory: "slow" });
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await text(".tracker-message", "Last updated");
    const newRow = {
      ...fixtures[5],
      id: "new",
      sourceQueueId: "new-source",
      company: "Spruce",
      createdAt: "2026-12-22T15:10:12Z",
    };
    await mock({ mockHistory: "ok", mockApplications: [...history, newRow] });
    await p.evaluate(() =>
      window.dispatchEvent(new Event("application.confirmed")),
    );
    await p.waitForTimeout(1120);
    await waitCount(6);
    assert.equal(await search.inputValue(), "engineer");
    assert.equal(await filter.inputValue(), "applied");
    assert.ok(
      await p.evaluate(
        () =>
          window.activeCard === document.activeElement &&
          window.activeCard.getAttribute("aria-expanded") === "true",
      ),
    );
    assert.ok(
      Math.abs(
        (await p.evaluate(
          () => window.activeCard.getBoundingClientRect().top,
        )) - top,
      ) < 3,
    );
    await action("clear").click();
    await waitCount(13);
    await expand(8);
    console.log(
      "PASS detail 501/missing, retry, retained last good list, filters, expanded state, focused node and scroll anchor during out-of-order refresh",
    );
    await p.evaluate(seed);
    await p.evaluate(() => testApi.queue());
    const second = await c.newPage();
    await second.goto(panel + "#job-queue");
    await second.locator(".employer").waitFor();
    const next = c.waitForEvent("page");
    await second.locator(".employer").click();
    const employer = await next;
    await employer.waitForURL(ats);
    await p.waitForFunction(async () =>
      (await chrome.storage.session.get("submission.tabs.mock:jordan-lee"))[
        "submission.tabs.mock:jordan-lee"
      ]?.some((r) => r.seen),
    );
    await p.bringToFront();
    await fresh();
    assert.equal(await p.getByText("Cascade Labs").count(), 0);
    await p.evaluate(
      () =>
        new Promise((resolve) => {
          void navigator.locks.request(
            "mock-confirm-mock:jordan-lee",
            () =>
              new Promise((done) => {
                window.releaseSave = done;
                resolve();
              }),
          );
        }),
    );
    await employer.evaluate(
      (html) => {
        const body = new DOMParser().parseFromString(html, "text/html").body;
        document.body.replaceChildren(...body.childNodes);
      },
      fs.readFileSync("tests/fixtures/fe08/receipt.html", "utf8"),
    );
    await second
      .locator(".submission-info")
      .filter({ hasText: "Saving your application" })
      .waitFor();
    await reload();
    assert.equal(await p.getByText("Cascade Labs").count(), 0);
    await p.evaluate(() => window.releaseSave());
    await waitCount(14);
    const latest = (await call("applications.list")).data.find(
      (a) => a.sourceQueueId === "from-queue",
    );
    assert.equal(latest.sourceQueueId, "from-queue");
    assert.equal(
      await p
        .getByText("Cascade Labs")
        .locator("xpath=ancestor::li")
        .getAttribute("data-application-id"),
      latest.id,
    );
    await second.locator("[data-view-application]").click();
    await second.locator(".application-links").waitFor();
    assert.equal(
      await second
        .locator(".application-summary[aria-expanded=true]")
        .locator("..")
        .getAttribute("data-application-id"),
      latest.id,
    );
    await mock({ mockApplications: [latest, ...history, newRow, latest] });
    await reload();
    await waitCount(14);
    assert.equal(await p.getByText("Cascade Labs").count(), 1);
    await second.close();
    await employer.close();
    console.log(
      "PASS FE-08 pending excluded, acknowledged submission triggers live refresh, exact View application link, stable record and replay suppression",
    );
    await p.bringToFront();
    await p.evaluate(async () =>
      chrome.sidePanel.open({
        windowId: (await chrome.windows.getCurrent()).id,
      }),
    );
    await p.waitForFunction(() =>
      chrome.extension
        .getViews()
        .some((w) => w !== window && w.document.querySelector("nav")),
    );
    await p.evaluate(() =>
      chrome.extension
        .getViews()
        .find((w) => w !== window && w.document.querySelector("nav"))
        .document.querySelector('nav [href="#application-tracker"]')
        .click(),
    );
    await p.waitForFunction(() =>
      chrome.extension
        .getViews()
        .some(
          (w) =>
            w !== window &&
            w.document.querySelectorAll(".application-row").length === 14,
        ),
    );
    console.log("PASS installed native Chrome Side Panel");
    const alt = {
      ...fixtures[1],
      id: "alt-only",
      company: "Alternate fixture",
      sourceQueueId: "other",
    };
    await mock({
      mockHistory: "slow",
      "mockApplications.mock:alternate": [alt],
    });
    assert.deepEqual(await p.evaluate(() => testApi.switchScope()), [
      "ACCESS_DENIED",
      ["alt-only"],
      "NOT_FOUND",
    ]);
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await text(".tracker-message", "Last updated");
    await call("account.signOut");
    await see('[data-state="signed-out"]');
    await mock({ mockHistory: "ok", mockApplications: [alt] });
    await p.click("[data-action=enter]");
    await see("nav");
    await p.click('nav [href="#application-tracker"]');
    await waitCount(1);
    await p.waitForTimeout(960);
    await text(".tracker-list", "Alternate fixture");
    assert.equal(await p.getByText("Cascade Labs").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS independent mock accounts, stale response rejected after lease change, logout clears rows and filters",
    );
  } catch (error) {
    console.error(
      (
        await p
          .locator("body")
          .innerText({ timeout: 1000 })
          .catch(() => "")
      ).slice(0, 540),
      errors,
    );
    throw error;
  } finally {
    await c.close();
  }
}
(async () => {
  try {
    await test();
  } finally {
    if (
      path.dirname(dir) === root &&
      path.basename(dir).startsWith("chrome-") &&
      fs.realpathSync(dir) === dir
    )
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
