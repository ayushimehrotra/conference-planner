// Mobile e2e + screenshot tests. Each test drives the real app against the test
// server and (a) asserts the behavior works, (b) writes a phone-sized screenshot
// to docs/screenshots/ for the README. Regenerate with `npm run shots`.
import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "screenshots");
const shot = (page, name) =>
  page.screenshot({ path: join(SHOTS, name), animations: "disabled" });

const tab = (page, view) => page.click(`.tab[data-view="${view}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  // App is ready once data has loaded and the brand is painted from config.js.
  await expect(page.locator("#brandTitle")).toHaveText(/My Agenda/);
  await expect(page.locator(".tab.active")).toHaveText(/My Agenda/);
});

test("agenda — empty state", async ({ page }) => {
  await expect(page.locator("#addFab")).toBeVisible();
  await shot(page, "agenda-empty.png");
});

test("browse — the day's program, logistics hidden by default", async ({ page }) => {
  await tab(page, "browse");
  await expect(page.getByText("Opening Keynote: Vision at Scale")).toBeVisible();
  await expect(page.getByText("Workshop on Embodied AI")).toBeVisible();
  // `break` is hidden from Browse by default.
  await expect(page.getByText("Coffee Break")).toHaveCount(0);
  await shot(page, "browse.png");
});

test("browse — a session expands to its scraped talk agenda, and talks can be exploded into the list", async ({ page }) => {
  await tab(page, "browse");

  // Expand the oral session to reveal its per-talk agenda (title + speaker + time),
  // each starrable onto My Agenda — the bespoke-scraped layer the platform calendar lacks.
  await page.click('.card[data-id="oral-100"] .expand-btn');
  await expect(page.getByText(/Talks & presentations \(2\)/)).toBeVisible();
  await expect(page.getByText("Fast Neural Surfaces")).toBeVisible();
  await expect(page.getByText("A. Researcher")).toBeVisible();
  await shot(page, "talks.png");

  // The Browse "show individual talks" toggle explodes talks into standalone cards
  // (each tagged with the session it came from).
  await page.check("#explodeTalks");
  await expect(page.locator('.card[data-id="oral-101"]')).toBeVisible();
  await expect(page.getByText("in Oral Session: 3D & Reconstruction").first()).toBeVisible();
});

test("papers — search filters the paper list", async ({ page }) => {
  await tab(page, "posters");
  await page.fill("#postersSearch", "toast");
  await expect(page.getByText("Transformers for Toast Classification")).toBeVisible();
  await expect(page.getByText("Self-Supervised Pretraining on Toast Crumbs")).toBeVisible();
  await expect(page.getByText("Diffusion Models of Rainfall")).toHaveCount(0);
  await shot(page, "papers-search.png");
});

test("star a session, a talk, and a paper → they appear on My Agenda", async ({ page }) => {
  // Star a keynote from Browse.
  await tab(page, "browse");
  await page.click('button.star[data-id="keynote-1"]');
  // Star an individual talk: expand the oral session, then star one of its talks.
  await page.click('.card[data-id="oral-100"] .expand-btn');
  await page.click('button.ministar[data-id="oral-101"]');
  // Star a paper from Papers.
  await tab(page, "posters");
  await page.fill("#postersSearch", "toast");
  await page.click('button.star[data-id="poster-502"]');
  // All three show on My Agenda, grouped under their day — the talk at its own time.
  await tab(page, "agenda");
  await expect(page.getByText("Opening Keynote: Vision at Scale")).toBeVisible();
  await expect(page.getByText("Fast Neural Surfaces")).toBeVisible();
  await expect(page.getByText("Transformers for Toast Classification")).toBeVisible();
  await shot(page, "agenda-filled.png");
});

test("robot picks — importing a curated file unlocks the 🤖 tab", async ({ page }) => {
  // The privileged Picks tab is hidden until a curated picks file is imported.
  await expect(page.locator("#robotTab")).toBeHidden();

  // Drive the real Import flow (⚙︎ → Import → file chooser).
  await page.click("#settingsBtn");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.click('[data-action="import"]'),
  ]);
  await chooser.setFiles(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "robot-picks.json"));

  // Tab appears; open it and check a pick rendered (title + score + reason).
  await expect(page.locator("#robotTab")).toBeVisible();
  await page.click('.tab[data-view="robot"]');
  await expect(page.getByText("Robot picks", { exact: false })).toBeVisible();
  await expect(page.getByText("Learning Depth from a Single Coffee Cup")).toBeVisible();
  await expect(page.getByText("92")).toBeVisible(); // the relevance×quality score badge
  await shot(page, "robot-picks.png");
});

test("settings sheet opens", async ({ page }) => {
  await page.click("#settingsBtn");
  await expect(page.locator("#sheet")).not.toHaveClass(/hidden/);
  await expect(page.locator("#sheetBody")).toBeVisible();
  await shot(page, "settings.png");
});

test("sync round-trips through the API (set passcode, save, reload, picks persist)", async ({ page }) => {
  // Star something, set a passcode so it syncs to the in-memory API.
  await tab(page, "browse");
  await page.click('button.star[data-id="keynote-1"]');
  await page.click("#settingsBtn");
  await page.fill("#s_pass", "test-passcode-123");
  await page.click('[data-action="save-pass"]');
  // Give the debounced push time to flush, then reload with localStorage cleared
  // so the only way the star comes back is a successful pull from the API.
  await page.waitForTimeout(500);
  await page.evaluate(() => localStorage.removeItem(`${window.CONF.id}.state`));
  await page.reload();
  await tab(page, "agenda");
  await expect(page.getByText("Opening Keynote: Vision at Scale")).toBeVisible();
});
