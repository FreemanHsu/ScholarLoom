import { expect, test } from "playwright/test";

const paperId = "paper:fixture:2024:fixture-paper";
const paperPath = `/papers/${encodeURIComponent(paperId)}`;
const insecureOrigin = "http://scholarloom.test";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const primary = { id: "topic:http-primary", title: "HTTP Primary", scope: "主要研究问题。" };
const secondary = { id: "topic:http-secondary", title: "HTTP Secondary", scope: "实质相关贡献。" };

test.beforeAll(async ({ request }) => {
  const submitted = await request.post("/api/imports", {
    data: { arxivUrl: "https://arxiv.org/abs/2401.12345v2" },
  });
  expect(submitted.status()).toBe(202);
  const importRequestId = (await submitted.json()).importRequest.id;
  await expect.poll(async () => {
    const response = await request.get(`/api/imports/${encodeURIComponent(importRequestId)}`);
    return (await response.json()).jobs.at(-1)?.state;
  }, { timeout: 30_000 }).toBe("succeeded");
  for (const direction of [primary, secondary]) {
    const created = await request.post("/api/directions", {
      headers: { "idempotency-key": `http-browser-${direction.id}` }, data: direction,
    });
    expect(created.status()).toBe(201);
  }
});

test("the saved paper opens while the automatic arXiv check is pending", async ({ page, baseURL }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(`${insecureOrigin}/**`, async (route) => {
    const original = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: `${baseURL}${original.pathname}${original.search}` }) });
  });

  let releaseCheck;
  const checkPending = new Promise((resolve) => { releaseCheck = resolve; });
  const checkPath = `/api${paperPath}/check-version`;
  await page.route(`${insecureOrigin}${checkPath}`, async (route) => {
    await checkPending;
    await route.abort("failed");
  });
  try {
    const automaticCheck = page.waitForRequest((request) =>
      new URL(request.url()).pathname === checkPath && request.method() === "POST");
    await page.goto(`${insecureOrigin}${paperPath}`, { waitUntil: "domcontentloaded" });
    await automaticCheck;
    await expect(page.getByRole("heading", { name: "Fixture Paper", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "正在载入 Paper…" })).toBeHidden();
    await expect(page.getByTitle("原始 PDF")).toHaveAttribute("src", /\/api\/artifacts\/[^/]+\/pdf#/);
    await expect(page.getByRole("button", { name: "检查新版本", exact: true })).toBeEnabled();
    expect(errors).toEqual([]);
  } finally {
    releaseCheck();
  }
});

test("aliases and directions can be edited and saved from an insecure HTTP origin", async ({ page, baseURL }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  // Serve the real application and fixture API under a non-loopback HTTP origin.
  // localhost is a secure context and would hide the LAN-only randomUUID failure.
  await page.route(`${insecureOrigin}/**`, async (route) => {
    const original = new URL(route.request().url());
    const response = await route.fetch({ url: `${baseURL}${original.pathname}${original.search}` });
    await route.fulfill({ response });
  });
  await page.goto(`${insecureOrigin}${paperPath}`, { waitUntil: "domcontentloaded" });
  expect(await page.evaluate(() => ({ secure: isSecureContext,
    randomUUID: typeof crypto.randomUUID, getRandomValues: typeof crypto.getRandomValues })))
    .toEqual({ secure: false, randomUUID: "undefined", getRandomValues: "function" });

  await page.getByRole("button", { name: "编辑别名与方向", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑 Paper 别名与方向" });
  await expect(editor).toBeVisible();
  expect(pageErrors).toEqual([]);
  await editor.getByRole("button", { name: "当前组织", exact: true }).click();
  await editor.getByRole("button", { name: "＋ 添加别名", exact: true }).click();
  await editor.getByRole("textbox", { name: "别名 1", exact: true }).fill("LAN Fixture Alias");
  await editor.getByRole("combobox", { name: "Primary Research Direction", exact: true }).selectOption(primary.id);
  await editor.getByRole("checkbox", { name: secondary.title, exact: true }).check();
  const savedResponse = page.waitForResponse((response) =>
    response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith("/organization"));
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  const saved = await savedResponse;
  expect(saved.status()).toBe(200);
  expect(saved.request().headers()["idempotency-key"]).toMatch(uuidPattern);
  await expect(editor).toBeHidden();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Fixture Paper", level: 1 })).toBeVisible();
  await expect(page.locator(".paper-props").getByText("LAN Fixture Alias", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "编辑别名与方向", exact: true }).click();
  await editor.getByRole("button", { name: "当前组织", exact: true }).click();
  await expect(editor.getByRole("textbox", { name: "别名 1", exact: true })).toHaveValue("LAN Fixture Alias");
  await expect(editor.getByRole("combobox", { name: "Primary Research Direction", exact: true })).toHaveValue(primary.id);
  await expect(editor.getByRole("checkbox", { name: secondary.title, exact: true })).toBeChecked();
  await editor.getByRole("button", { name: "关闭", exact: true }).click();

  // The former organization workspace now lands in the review inbox; directions are created from the sidebar.
  await page.goto(`${insecureOrigin}/papers/organize`, { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/reviews\?kind=organization$/);
  const sidebar = page.getByRole("complementary", { name: "ScholarLoom 导航" });
  await sidebar.getByRole("button", { name: "新建研究方向", exact: true }).click();
  const directionForm = page.getByRole("dialog", { name: "新建研究方向" }).locator(".direction-create-form");
  await directionForm.getByLabel("方向名称", { exact: true }).fill("LAN Created Direction");
  await directionForm.getByLabel("稳定 ID", { exact: true }).fill("topic:lan-created-direction");
  await directionForm.getByLabel("Scope", { exact: true }).fill("通过普通 HTTP 创建并持久化的研究方向。");
  const createdResponse = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === "/api/directions");
  await directionForm.getByRole("button", { name: "创建方向", exact: true }).click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  expect(created.request().headers()["idempotency-key"]).toMatch(uuidPattern);
  await expect(directionForm.getByRole("status")).toHaveText("已保存");
  await page.reload({ waitUntil: "domcontentloaded" });
  await sidebar.getByRole("link", { name: /LAN Created Direction/ }).click();
  await expect(page.getByRole("heading", { name: "LAN Created Direction", level: 1 })).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("a stale save from a second LAN editor is rejected and reloads the latest organization", async ({ browser, baseURL }) => {
  const editors = [];
  for (let index = 0; index < 2; index += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route(`${insecureOrigin}/**`, async (route) => {
      const original = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: `${baseURL}${original.pathname}${original.search}` }) });
    });
    await page.goto(`${insecureOrigin}${paperPath}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "编辑别名与方向", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "编辑 Paper 别名与方向" });
    await dialog.getByRole("button", { name: "当前组织", exact: true }).click();
    editors.push({ context, page, dialog, pageErrors });
  }
  const [first, second] = editors;
  try {
    const aliasCount = await first.dialog.getByRole("textbox", { name: /^别名 \d+$/ }).count();
    await first.dialog.getByRole("button", { name: "＋ 添加别名", exact: true }).click();
    await first.dialog.getByRole("textbox", { name: `别名 ${aliasCount + 1}`, exact: true }).fill("Editor A Alias");
    const firstSave = first.page.waitForResponse((response) =>
      response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith("/organization"));
    await first.dialog.getByRole("button", { name: "保存", exact: true }).click();
    expect((await firstSave).status()).toBe(200);
    await expect(first.dialog).toBeHidden();

    await second.dialog.getByRole("button", { name: "＋ 添加别名", exact: true }).click();
    await second.dialog.getByRole("textbox", { name: `别名 ${aliasCount + 1}`, exact: true }).fill("Editor B Alias");
    const staleSave = second.page.waitForResponse((response) =>
      response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith("/organization"));
    await second.dialog.getByRole("button", { name: "保存", exact: true }).click();
    const stale = await staleSave;
    expect(stale.status()).toBe(409);
    expect(await stale.json()).toEqual({ code: "paper-organization-stale" });
    await expect(second.dialog.getByText("别名与方向已被其他人修改，已载入最新内容；请确认后重新保存。")).toBeVisible();
    await expect(second.dialog.getByRole("textbox", { name: `别名 ${aliasCount + 1}`, exact: true }))
      .toHaveValue("Editor A Alias");

    await second.dialog.getByRole("button", { name: "＋ 添加别名", exact: true }).click();
    await second.dialog.getByRole("textbox", { name: `别名 ${aliasCount + 2}`, exact: true }).fill("Editor B Alias");
    const retriedSave = second.page.waitForResponse((response) =>
      response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith("/organization"));
    await second.dialog.getByRole("button", { name: "保存", exact: true }).click();
    expect((await retriedSave).status()).toBe(200);
    await expect(second.dialog).toBeHidden();

    await first.page.reload({ waitUntil: "domcontentloaded" });
    await first.page.getByRole("button", { name: "编辑别名与方向", exact: true }).click();
    await first.dialog.getByRole("button", { name: "当前组织", exact: true }).click();
    await expect(first.dialog.getByRole("textbox", { name: `别名 ${aliasCount + 1}`, exact: true })).toHaveValue("Editor A Alias");
    await expect(first.dialog.getByRole("textbox", { name: `别名 ${aliasCount + 2}`, exact: true })).toHaveValue("Editor B Alias");
    expect(first.pageErrors).toEqual([]);
    expect(second.pageErrors).toEqual([]);
  } finally {
    for (const editor of editors) await editor.context.close();
  }
});
