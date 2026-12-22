import { expect, test } from "@playwright/test";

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

test("a long result expands in place to show a match near its end, and collapses again", async ({ page }) => {
  // A filter in the URL too: expanding must keep the query, the filter and the URL as they are.
  await page.goto("/?q=clearQueue&language=js");
  const card = page.getByRole("article");
  await expect(card).toHaveCount(1);

  const definition = card.getByText("const clearQueue = () => {");
  const toggle = card.getByRole("button", { name: "Show all 60 lines (clearQueue on line 52)" });
  await expect(definition).toHaveCount(0); // the preview stops at line 14
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(definition).toBeVisible();
  await expect(card.locator("code span", { hasText: /^52$/ })).toBeVisible(); // the file's own line number
  const collapse = card.getByRole("button", { name: "Show fewer lines" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(page).toHaveURL(/\?q=clearQueue&language=js$/);
  await expect(page.getByLabel("Search query")).toHaveValue("clearQueue");
  await expect(page.getByLabel("Language")).toHaveValue("js");

  await page.keyboard.press("Enter"); // focus stayed on the toggle
  await expect(definition).toHaveCount(0);

  await test.step("on a phone, long lines scroll inside the code block instead of widening the page", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test("results do not wait for the filter options", async ({ page, request }) => {
  const facets = (mode: string) => request.post(`http://127.0.0.1:3101/__test/facets?mode=${mode}`);
  await facets("hang"); // /search/facets never answers; the web app gives up after 3 s
  try {
    await page.goto("/?q=retry&language=py", { waitUntil: "commit" });
    // Well inside the facets timeout: the search did not queue behind them.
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
