import { expect, test } from "playwright/test";

const paperId = "paper:fixture:2024:fixture-paper";
const paperPath = `/papers/${encodeURIComponent(paperId)}`;
const direction = { id: "topic:workspace-direction", title: "Workspace Direction", scope: "论文工作区 journey 使用的方向。" };
const modifier = process.platform === "darwin" ? "Meta" : "Control";

async function waitFor(request, path, predicate) {
  await expect.poll(async () => predicate(await (await request.get(path)).json()), { timeout: 30_000 }).toBe(true);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  if ((await request.get(`/api${paperPath}`)).ok()) return;
  const submitted = await request.post("/api/imports", { data: { arxivUrl: "https://arxiv.org/abs/2401.12345v2" } });
  expect([200, 202]).toContain(submitted.status());
  const importRequestId = (await submitted.json()).importRequest.id;
  await waitFor(request, `/api/imports/${encodeURIComponent(importRequestId)}`,
    (body) => body.jobs.at(-1)?.state === "succeeded");
  // A taxonomy candidate and an organization proposal give the inbox two organization items.
  const taxonomy = await request.post("/api/paper-taxonomy/bootstrap", {
    headers: { "idempotency-key": "workspace-taxonomy" }, data: { mode: "next", limit: 100 } });
  expect(taxonomy.status(), await taxonomy.text()).toBe(202);
  await waitFor(request, "/api/paper-taxonomy/bootstrap",
    (body) => body.proposals.some((proposal) => proposal.reviewStatus === "pending"));
  const created = await request.post("/api/directions", {
    headers: { "idempotency-key": "workspace-direction" }, data: direction });
  expect([200, 201]).toContain(created.status());
  const regenerated = await request.post(`/api${paperPath}/organization-suggestions`, {
    headers: { "idempotency-key": "workspace-primary" }, data: { scope: "primary" } });
  expect(regenerated.status(), await regenerated.text()).toBe(202);
  await waitFor(request, "/api/paper-organization/queue?view=pending",
    (body) => body.items.some((item) => item.paper.id === paperId));
});

test("the paper page keeps tabs, source and discussion panels in restorable URLs", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(paperPath);
  await expect(page.getByRole("heading", { name: "Fixture Paper", level: 1 })).toBeVisible();
  const pdfPanel = page.getByRole("complementary", { name: "原文 PDF" });
  const discussionPanel = page.getByRole("complementary", { name: "论文讨论" });
  const sourceToggle = page.getByRole("button", { name: "原文", exact: true });
  const discussionToggle = page.getByRole("button", { name: "讨论", exact: true });
  await expect(pdfPanel).toBeVisible();
  await expect(sourceToggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("separator", { name: "调整正文与侧栏宽度" })).toBeVisible();

  await pdfPanel.getByRole("button", { name: "关闭原文" }).click();
  await expect(page).toHaveURL(/\?pdf=closed$/);
  await expect(pdfPanel).toBeHidden();
  await expect(page.getByRole("complementary", { name: "本页目录" })).toBeVisible();
  await page.reload();
  await expect(pdfPanel).toBeHidden();
  await expect(sourceToggle).toHaveAttribute("aria-pressed", "false");

  const tabs = page.getByRole("navigation", { name: "论文内容" });
  await tabs.getByRole("link", { name: "知识" }).click();
  await expect(page).toHaveURL(/tab=knowledge/);
  await expect(page.getByText("还没有沉淀的知识")).toBeVisible();
  await tabs.getByRole("link", { name: "版本" }).click();
  await expect(page).toHaveURL(/tab=versions/);
  await page.reload();
  await expect(tabs.getByRole("link", { name: "版本" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "精读" }).click();
  await expect(page).not.toHaveURL(/tab=/);

  await page.getByRole("button", { name: /Table 1 reports accuracy 91\.2\./ }).click();
  await expect(page).toHaveURL(/pdf=open&page=2&anchor=/);
  await expect(pdfPanel).toBeVisible();
  await expect(page.getByTitle("原始 PDF")).toHaveAttribute("src", /#page=2&/);

  await discussionToggle.click();
  await expect(page).toHaveURL(/mode=discussion/);
  await expect(discussionPanel).toBeVisible();
  await expect(pdfPanel).toBeHidden();
  const composer = discussionPanel.getByRole("textbox", { name: "Paper question" });
  await composer.fill("这篇论文的主要结论是什么？");
  await composer.press(`${modifier}+Enter`);
  await expect(page).toHaveURL(new RegExp(`${paperPath}/conversations/[^/?]+`));
  await expect(discussionPanel.locator(".message.assistant").first()).toBeVisible({ timeout: 30_000 });
  const conversationUrl = page.url();
  await page.reload();
  await expect(discussionPanel.locator(".message.user")).toContainText("这篇论文的主要结论是什么？");

  await discussionPanel.getByRole("button", { name: "关闭讨论" }).click();
  await expect(page).not.toHaveURL(/conversations|mode=discussion/);
  await tabs.getByRole("link", { name: "讨论" }).click();
  await expect(page).toHaveURL(/tab=discussions/);
  await page.getByRole("link", { name: /这篇论文的主要结论是什么/ }).click();
  await expect(page).toHaveURL(conversationUrl.replace(/\?.*$/, "") + "?tab=discussions");
  await expect(discussionPanel).toBeVisible();
  await page.screenshot({ path: "output/playwright/workspace/paper-discussion.png" });
  expect(errors).toEqual([]);
});

test("the review inbox selects items by URL and keyboard and returns from the paper", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/papers/organize");
  await expect(page).toHaveURL(/\/reviews\?kind=organization$/);
  const list = page.getByRole("region", { name: "审核事项" });
  const detail = page.getByRole("region", { name: "审核详情" });
  await expect(list.getByRole("link", { name: /Fixture Research/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /Fixture Paper/ })).toBeVisible();

  await list.getByRole("link", { name: /Fixture Paper/ }).click();
  await expect(page).toHaveURL(/kind=organization&item=/);
  await expect(detail.getByText("Primary 方向")).toBeVisible();
  const paperItemUrl = page.url();
  await page.locator("body").click({ position: { x: 900, y: 20 } });
  await page.keyboard.press("k");
  await expect(detail.getByRole("heading", { name: "Fixture Research", level: 1 })).toBeVisible();
  await page.keyboard.press("j");
  await expect(page).toHaveURL(paperItemUrl);

  await detail.getByRole("link", { name: "打开论文" }).click();
  await expect(page).toHaveURL(/return=%2Freviews/);
  const crumbs = page.getByRole("navigation", { name: "当前位置" });
  await crumbs.getByRole("link", { name: "审核" }).click();
  await expect(page).toHaveURL(paperItemUrl);
  await expect(detail.getByText("Primary 方向")).toBeVisible();

  await page.getByRole("button", { name: "方向策展" }).click();
  const sheet = page.getByRole("dialog", { name: "方向策展与历史论文回填" });
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  expect(errors).toEqual([]);
});

test("library multi-select applies organization proposals in a batch", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/papers");
  const table = page.getByRole("table", { name: "论文目录" });
  await table.getByRole("checkbox", { name: /^选择：/ }).first().check();
  const bar = page.getByRole("region", { name: "批量操作" });
  await expect(bar).toContainText("已选 1 篇");
  await expect(bar).toContainText("1 条别名与方向建议可批量处理");
  await bar.getByRole("button", { name: "预览批量确认" }).click();
  await bar.getByRole("button", { name: "确认批量接受" }).click();
  await expect(bar).toBeHidden({ timeout: 30_000 });
  await expect(table.getByRole("link", { name: direction.title })).toBeVisible();
  await page.goto(paperPath);
  await expect(page.locator(".paper-props").getByRole("link", { name: direction.title })).toBeVisible();
  expect(errors).toEqual([]);
});

test("on a phone the paper opens without a side panel and the source opens on demand", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(paperPath);
  await expect(page.getByRole("heading", { name: "Fixture Paper", level: 1 })).toBeVisible();
  const pdfPanel = page.getByRole("complementary", { name: "原文 PDF" });
  await expect(pdfPanel).toBeHidden();
  await page.getByRole("button", { name: "原文", exact: true }).click();
  await expect(page).toHaveURL(/pdf=open/);
  await expect(pdfPanel).toBeInViewport();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "output/playwright/workspace/phone-source.png" });
});
