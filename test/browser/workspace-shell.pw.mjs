import { expect, test } from "playwright/test";

const paperId = "paper:fixture:2024:fixture-paper";
const direction = { id: "topic:shell-world-models", title: "Shell World Models",
  scope: "预测世界演化并与动作耦合的模型。\n\n### Excludes\n\n- 纯视频生成。" };
const other = { id: "topic:shell-other", title: "Shell Other Direction", scope: "另一个方向。" };
const modifier = process.platform === "darwin" ? "Meta" : "Control";

test.beforeAll(async ({ request }) => {
  const submitted = await request.post("/api/imports", { data: { arxivUrl: "https://arxiv.org/abs/2401.12345v2" } });
  expect([200, 202]).toContain(submitted.status());
  const importRequestId = (await submitted.json()).importRequest.id;
  await expect.poll(async () => {
    const response = await request.get(`/api/imports/${encodeURIComponent(importRequestId)}`);
    return (await response.json()).jobs.at(-1)?.state;
  }, { timeout: 30_000 }).toBe("succeeded");
  for (const item of [direction, other]) {
    const created = await request.post("/api/directions", { headers: { "idempotency-key": `shell-${item.id}` }, data: item });
    expect([200, 201]).toContain(created.status());
  }
  const saved = await request.put(`/api/papers/${encodeURIComponent(paperId)}/organization`, {
    headers: { "idempotency-key": "shell-organization" },
    data: { aliases: [{ name: "ShellAlias", kind: "model-name", preferred: true }],
      directions: [{ topicId: direction.id, role: "primary" }] },
  });
  expect(saved.status(), await saved.text()).toBe(200);
});

test("sidebar, direction pages, library views and the command palette navigate with restorable URLs", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("今天从哪里继续？");
  const sidebar = page.getByRole("complementary", { name: "ScholarLoom 导航" });
  const directionLink = sidebar.getByRole("link", { name: /Shell World Models/ });
  await expect(directionLink).toContainText("1");

  await directionLink.click();
  await expect(page).toHaveURL(/\/directions\/topic%3Ashell-world-models$/);
  await expect(page.getByRole("heading", { name: direction.title, level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "当前位置" })).toContainText(direction.title);
  await expect(page.getByRole("link", { name: /ShellAlias/ })).toBeVisible();
  await page.getByRole("link", { name: "范围与边界" }).click();
  await expect(page).toHaveURL(/\?tab=scope$/);
  await expect(page.getByText("纯视频生成。")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "范围与边界" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "管理方向" }).click();
  const manager = page.getByRole("dialog", { name: `管理方向：${direction.title}` });
  await expect(manager.getByRole("textbox", { name: "新名称" })).toHaveValue(direction.title);
  await page.keyboard.press("Escape");
  await expect(manager).toBeHidden();

  await sidebar.getByRole("link", { name: /论文库/ }).click();
  await expect(page).toHaveURL(/\/papers$/);
  const table = page.getByRole("table", { name: "论文目录" });
  await expect(table.getByRole("link", { name: /ShellAlias/ })).toBeVisible();
  await page.getByRole("button", { name: "按方向" }).click();
  await expect(page).toHaveURL(/layout=grouped/);
  await expect(table.getByRole("row", { name: /Shell World Models 1/ })).toBeVisible();
  await page.getByRole("searchbox").or(page.getByRole("textbox", { name: "搜索论文标题、Alias、作者或研究方向" })).fill("ShellAlias");
  await expect(page).toHaveURL(/q=ShellAlias/);
  await page.goBack();
  await expect(page).toHaveURL(/\/papers\?layout=grouped$/);

  await page.keyboard.press(`${modifier}+k`);
  const palette = page.getByRole("dialog", { name: "搜索与命令" });
  await palette.getByRole("combobox").fill("shell other");
  await expect(palette.getByRole("option", { name: /Shell Other Direction/ })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/directions\/topic%3Ashell-other$/);
  await expect(page.getByText("这个方向还没有论文")).toBeVisible();
  await page.keyboard.press(`${modifier}+k`);
  await palette.getByRole("combobox").fill("shellalias");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/papers/${encodeURIComponent(paperId)}$`));
  await expect(page.getByRole("navigation", { name: "当前位置" })).toContainText("Shell World Models");

  await sidebar.getByRole("button", { name: "导入论文" }).click();
  const importDialog = page.getByRole("dialog", { name: "导入论文" });
  await expect(importDialog.getByRole("textbox", { name: "arXiv 或 PDF 直链" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(importDialog).toBeHidden();

  await page.locator("body").click({ position: { x: 900, y: 20 } });
  await page.keyboard.press("[");
  await expect(sidebar).toBeHidden();
  await page.getByRole("button", { name: "展开侧栏" }).click();
  await expect(sidebar).toBeVisible();
  expect(errors).toEqual([]);
});

test("knowledge question history loads when entering from another page without asking", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const saved = { id: "knowledge-conversation:shell-history", title: "Shell 历史问题", status: "active",
    createdAt: "2026-11-20T08:00:00.000Z", updatedAt: "2026-11-20T08:05:00.000Z", messageCount: 2 };
  await page.route("**/api/knowledge-conversations?view=active", (route) =>
    route.fulfill({ json: { conversations: [saved] } }));
  await page.goto("/papers");
  const sidebar = page.getByRole("complementary", { name: "ScholarLoom 导航" });
  await sidebar.getByRole("link", { name: /知识问答/ }).click();
  await expect(page).toHaveURL(/\/questions$/);
  await page.getByRole("button", { name: "历史" }).click();
  const history = page.getByRole("navigation", { name: "Knowledge Conversations" });
  await expect(history.getByRole("link", { name: /Shell 历史问题/ })).toBeVisible();
  await expect(history).not.toContainText("成功回答后");
  expect(errors).toEqual([]);
});

test("direct PDF import shows background progress, reports failures and opens the acquired paper", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "ScholarLoom 导航" });
  await sidebar.getByRole("button", { name: "导入论文" }).click();
  const dialog = page.getByRole("dialog", { name: "导入论文" });
  const input = dialog.getByRole("textbox", { name: "arXiv 或 PDF 直链" });

  await input.fill("https://papers.example.test/not-a-pdf.pdf");
  await dialog.getByRole("button", { name: "导入并阅读" }).click();
  await expect(dialog.getByRole("alert")).toContainText("PDF 下载失败");
  const retryResponse = page.waitForResponse((response) => response.request().method() === "POST" &&
    /\/api\/jobs\/[^/]+\/retry$/.test(new URL(response.url()).pathname));
  await dialog.getByRole("button", { name: "重试此来源" }).click();
  expect((await retryResponse).status()).toBe(202);
  await expect(dialog.getByRole("alert")).toContainText("paper-source-not-pdf");

  await input.fill("https://papers.example.test/slow-direct-pdf.pdf");
  const submitResponse = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === "/api/imports");
  await dialog.getByRole("button", { name: "导入并阅读" }).click();
  const accepted = await submitResponse;
  expect(accepted.status()).toBe(202);
  const { importRequest } = await accepted.json();
  expect(importRequest.status).toBe("pending");
  await expect(dialog.getByRole("status")).toContainText("正在下载 PDF · 400 B");
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: /^正在下载 PDF/ }).click();
  await expect(dialog.getByRole("status")).toContainText("正在解析 PDF");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/papers\/paper%3Apdf%3A/);
  await expect(page.getByRole("button", { name: "正在生成摘要" })).toBeVisible();
  await expect.poll(async () => {
    const response = await page.request.get(`/api/imports/${encodeURIComponent(importRequest.id)}`);
    return (await response.json()).jobs.at(-1)?.state;
  }).toBe("succeeded");
  await expect(page.getByText("Locate Anything Fixture", { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("the sidebar becomes a drawer on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "ScholarLoom 导航" });
  await expect(sidebar).not.toBeInViewport();
  await page.getByRole("button", { name: "打开导航" }).click();
  await expect(sidebar).toBeInViewport();
  await sidebar.getByRole("link", { name: /Shell World Models/ }).click();
  await expect(page).toHaveURL(/\/directions\/topic%3Ashell-world-models$/);
  await expect(sidebar).not.toBeInViewport();
  await expect(page.getByRole("heading", { name: direction.title, level: 1 })).toBeVisible();
});
