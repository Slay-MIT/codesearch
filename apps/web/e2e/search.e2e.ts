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
