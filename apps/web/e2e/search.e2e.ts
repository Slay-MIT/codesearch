import { type Locator, type Page, expect, test } from "@playwright/test";

// The fake api is shared: without this, one failing test leaves it broken for the ones after it.
test.beforeEach(async ({ request }) => {
  for (const reset of ["facets?mode=ok", "asleep?failures=0", "hold?ms=0"]) {
    await request.post(`http://127.0.0.1:3101/__test/${reset}`);
  }
});

/**
 * One smoke test for the whole UI, run in a real browser against the production build and a fake
 * api (see fake-api.mjs). It follows what a person does: search, see why results ranked, narrow
 * by filters, clear them, and meet the two failure states. Each step builds on the one before.
 */
test("search, narrow with filters, and see failures clearly", async ({ page }) => {
  const articles = page.getByRole("article");
  const language = page.getByLabel("Language");

  await test.step("the home page offers the languages and repos that exist", async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "CodeSearch" })).toBeVisible();
    await expect(language.locator("option")).toHaveText(["All languages", "py (2)", "ts (1)"]);
  });

  await test.step("a search shows ranked results, each with the four 'why' bars", async () => {
    await page.getByLabel("Search query").fill("retry");
    await page.getByRole("button", { name: "Search" }).click();

    await expect(page).toHaveURL(/[?&]q=retry/);
    await expect(articles).toHaveCount(3);
    await expect(articles.first()).toContainText("psf/requests");
    const bars = articles.first().getByRole("list", { name: "Why this result ranked here" });
    await expect(bars.getByRole("listitem")).toHaveCount(4);
  });

  await test.step("the language filter narrows the results and lives in the URL", async () => {
    await language.selectOption("py");
    await page.getByRole("button", { name: "Search" }).click();

    await expect(page).toHaveURL(/language=py/);
    await expect(articles).toHaveCount(2);
    await expect(page.getByText("(language py)")).toBeVisible();
    await expect(language).toHaveValue("py"); // the form still shows what is applied
  });

  await test.step("the repo filter works alone, and 'clear filters' undoes both", async () => {
    await language.selectOption(""); // back to all languages
    await page.getByLabel("Repository").fill("colinhacks/zod");
    await page.getByRole("button", { name: "Search" }).click();

    await expect(articles).toHaveCount(1);
    await expect(articles.first()).toContainText("colinhacks/zod");

    await page.getByRole("link", { name: "clear filters" }).click();
    await expect(page).not.toHaveURL(/repo=/);
    await expect(articles).toHaveCount(3);

    // Every search is a history entry: Back restores the filtered search, form included.
    await page.goBack();
    await expect(page).toHaveURL(/repo=colinhacks%2Fzod/);
    await expect(articles).toHaveCount(1);
    await expect(page.getByLabel("Repository")).toHaveValue("colinhacks/zod");
    await page.goForward(); // and Forward returns to the cleared search the next steps start from
    await expect(articles).toHaveCount(3);
    await expect(page.getByLabel("Repository")).toHaveValue("");
  });

  await test.step("a down retriever shows a partial-results banner, not an error", async () => {
    await page.getByLabel("Search query").fill("degraded");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Partial results" })).toBeVisible();
    await expect(articles).toHaveCount(3);
  });

  await test.step("a down backend shows a clear message", async () => {
    await page.getByLabel("Search query").fill("down");
    await page.getByRole("button", { name: "Search" }).click();
    // Next also keeps an empty role=alert route announcer on the page, hence the text filter.
    await expect(page.getByRole("alert").filter({ hasText: "Search is unavailable" })).toBeVisible();
    await expect(articles).toHaveCount(0);
  });
});

/**
 * Where the code line containing `text` sits relative to the scrollable code block, and how far
 * the block and the page have scrolled. `toBeVisible()` cannot answer this: a line inside an
 * overflow-scrolled block counts as visible even when it is scrolled out of the block's frame.
 */
async function geometry(card: Locator, text: string) {
  const pre = card.locator("pre");
  const line = card.locator("code > span", { hasText: text }).last().locator("span").last();
  const [preBox, lineBox, scrollTop, pageY] = await Promise.all([
    pre.boundingBox(),
    line.boundingBox(),
    pre.evaluate((el) => el.scrollTop),
    card.page().evaluate(() => window.scrollY),
  ]);
  return { preBox: preBox!, lineBox: lineBox!, scrollTop, pageY };
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844 },
]) {
  test(`${viewport.name}: expanding scrolls the code block to the hidden match; collapse and re-expand repeat it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    // A filter in the URL too: expanding must keep the query, the filter and the URL as they are.
    await page.goto("/?q=clearQueue&language=js");
    const card = page.getByRole("article");
    await expect(card).toHaveCount(1);

    const definition = "const clearQueue = () => {";
    const toggle = card.getByRole("button", { name: "Show all 60 lines (clearQueue on line 52)" });
    const collapse = card.getByRole("button", { name: "Show fewer lines" });
    await expect(card.getByText(definition)).toHaveCount(0); // the preview stops at line 14
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    for (const round of [1, 2]) {
      await test.step(`expand (round ${round}) with the keyboard`, async () => {
        await toggle.focus();
        const pageBefore = await page.evaluate(() => window.scrollY);
        await page.keyboard.press("Enter");
        await expect(collapse).toHaveAttribute("aria-expanded", "true");
        await expect(collapse).toBeFocused();

        // The match line lies inside the block's visible vertical bounds, with context above it.
        await expect(async () => {
          const g = await geometry(card, definition);
          expect(g.scrollTop).toBeGreaterThan(0);
          expect(g.lineBox.y).toBeGreaterThanOrEqual(g.preBox.y);
          expect(g.lineBox.y + g.lineBox.height).toBeLessThanOrEqual(g.preBox.y + g.preBox.height);
          expect(g.lineBox.y - g.preBox.y).toBeGreaterThan(g.lineBox.height); // some lines above it
          expect(g.pageY).toBe(pageBefore); // only the block scrolled, not the page
        }).toPass({ timeout: 3_000 });

        await expect(card.locator("code span", { hasText: /^52$/ })).toBeVisible(); // the file's own number
        await expect(page).toHaveURL(/\?q=clearQueue&language=js$/);
        await expect(page.getByLabel("Search query")).toHaveValue("clearQueue");
        await expect(page.getByLabel("Language")).toHaveValue("js");
      });

      await test.step(`collapse (round ${round})`, async () => {
        await page.keyboard.press("Enter"); // focus stayed on the toggle
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(card.getByText(definition)).toHaveCount(0);
        expect((await geometry(card, "line 2 of")).scrollTop).toBe(0);
      });
    }

    // Long lines scroll inside the code block instead of widening the page.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  });
}

test("a result with no literal match expands without scrolling the code block", async ({ page }) => {
  // Prose has no identifier to look for: nothing is flagged, so nothing may be scrolled to.
  await page.goto("/?q=queue%20implementation");
  const card = page.getByRole("article");
  const toggle = card.getByRole("button", { name: "Show all 60 lines" }); // no "(... on line N)" hint
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(card.getByRole("button", { name: "Show fewer lines" })).toBeVisible();
  expect((await geometry(card, "line 2 of")).scrollTop).toBe(0);
  await expect(card.locator("code span.contents")).toHaveCount(60);
});

test("short results get no expand button", async ({ page }) => {
  await page.goto("/?q=retry");
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByRole("article").getByRole("button")).toHaveCount(0);
});

test("two long results expand and scroll independently", async ({ page }) => {
  await page.goto("/?q=clearQueue%20clearQueue");
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(2);
  const [first, second] = [cards.nth(0), cards.nth(1)];
  const definition = "const clearQueue = () => {";

  await first.getByRole("button", { name: /^Show all 60 lines/ }).click();
  await expect(async () => {
    const g = await geometry(first, definition);
    expect(g.lineBox.y).toBeGreaterThanOrEqual(g.preBox.y);
    expect(g.lineBox.y + g.lineBox.height).toBeLessThanOrEqual(g.preBox.y + g.preBox.height);
  }).toPass({ timeout: 3_000 });
  // The other card is untouched: still collapsed and unscrolled.
  await expect(second.getByRole("button", { name: /^Show all 60 lines/ })).toHaveAttribute("aria-expanded", "false");
  expect((await geometry(second, "line 2 of")).scrollTop).toBe(0);

  await second.getByRole("button", { name: /^Show all 60 lines/ }).click();
  await expect(async () => {
    const g = await geometry(second, definition);
    expect(g.lineBox.y).toBeGreaterThanOrEqual(g.preBox.y);
    expect(g.lineBox.y + g.lineBox.height).toBeLessThanOrEqual(g.preBox.y + g.preBox.height);
  }).toPass({ timeout: 3_000 });
  expect((await geometry(first, definition)).scrollTop).toBeGreaterThan(0); // first keeps its place
});

test("results do not wait for the filter options", async ({ page, request }) => {
  const facets = (mode: string) => request.post(`http://127.0.0.1:3101/__test/facets?mode=${mode}`);
  await facets("slow"); // /search/facets fails after 4 s
  try {
    await page.goto("/?q=retry&language=py", { waitUntil: "commit" });
    // Well before the facets fail: the search did not queue behind them.
    await expect(page.getByRole("article")).toHaveCount(2, { timeout: 2_500 });

    // Once the facets give up, the applied filter is kept and said so, and survives a new search.
    await expect(page.getByText("Filters are unavailable right now; still applying language py.")).toBeVisible();
    await page.getByLabel("Search query").fill("session");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/q=session&language=py/);
  } finally {
    await facets("ok");
  }
});

/** The page is waiting, not broken: a calm status while it retries, and the red alert only once it gives up. */
const waitingNotice = (page: Page) => page.getByRole("status").filter({ hasText: "Waiting for the search service" });
const unavailableAlert = (page: Page) => page.getByRole("alert").filter({ hasText: "Search is unavailable" });

test("a search made while the api is starting up finishes by itself", async ({ page, request }) => {
  // The host answers for the api: once with a 429, once with a 503, neither in JSON.
  await request.post("http://127.0.0.1:3101/__test/asleep?failures=2");
  await page.goto("/?q=retry&language=py");

  await expect(waitingNotice(page)).toContainText("This page keeps trying");
  await expect(unavailableAlert(page)).toHaveCount(0);
  // No click and no reload from here on: two failed attempts, then the results.
  await expect(page.getByRole("article")).toHaveCount(2, { timeout: 15_000 });
  await expect(waitingNotice(page)).toHaveCount(0);
  await expect(page).toHaveURL(/q=retry&language=py/);
});

test("while the host holds the request to start the api, the page explains the wait", async ({ page, request }) => {
  await request.post("http://127.0.0.1:3101/__test/hold?ms=6000");
  await page.goto("/?q=retry", { waitUntil: "commit" });

  const hint = page.getByText("The search service may be starting up");
  await expect(page.getByLabel("Searching")).toBeVisible();
  await expect(hint).toBeHidden(); // an ordinary search is over long before this shows
  await expect(hint).toBeVisible();

  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(hint).toHaveCount(0);
  // The filters waited as long as the search did, so they are there too.
  await expect(page.getByLabel("Language").locator("option")).toHaveText(["All languages", "py (2)", "ts (1)"]);
});

test("the page gives up after 12 more attempts instead of asking a dead api forever", async ({ page, request }) => {
  const asleep = async (failures: number) =>
    (await request.post(`http://127.0.0.1:3101/__test/asleep?failures=${failures}`)).json();
  await asleep(1000);
  await page.clock.install(); // to skip the 5 s waits
  await page.goto("/?q=retry");
  await expect(waitingNotice(page)).toBeVisible();

  const skipOneWait = () => page.clock.fastForward(5_000);
  await expect(async () => {
    await skipOneWait();
    await expect(unavailableAlert(page)).toContainText("still not answering", { timeout: 1 });
  }).toPass({ intervals: [200], timeout: 25_000 });
  await expect(waitingNotice(page)).toHaveCount(0);

  for (let i = 0; i < 3; i++) await skipOneWait(); // nothing may be scheduled any more
  await page.waitForTimeout(500);
  expect(await asleep(0)).toEqual({ previouslyLeft: 1000 - 1 - 12 });
});

test("a page with no keyword match says so, without claiming that none exists", async ({ page }) => {
  const notice = page.getByRole("status").filter({ hasText: "found by meaning only" });

  await page.goto("/?q=qwxzv");
  await expect(page.getByRole("article")).toHaveCount(3); // kept: a misspelled name often still finds its target
  await expect(notice).toContainText("No keyword matches appear in the results shown");
  await expect(notice).not.toContainText("exact match");
  await expect(notice).not.toContainText("filters");

  await page.goto("/?q=qwxzv&language=py"); // here the filter can be the reason, not the spelling
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(notice).toContainText("adjust your filters");

  await page.goto("/?q=retry");
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(notice).toHaveCount(0);
});
