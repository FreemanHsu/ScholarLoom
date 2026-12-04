import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "playwright/test";

const paperPath = `/papers/${encodeURIComponent("paper:fixture:2024:fixture-paper")}`;
const answer = String.raw`**欧拉更新与 CPS**

行内 \(\sigma_k\) 与 $v_k$。

\[
\boxed{a_{k+1}^{\rm Euler}=(1-\sigma_{k+1})\hat a_{{\rm data},k}+\sigma_{k+1}\hat\epsilon_k}
\]

\[s_k=\operatorname{clip}\!\left(\sigma_{k+1}\sin(\eta\pi/2),s_{\min},s_{\max}\right)\]

[参考](https://example.test) [pdf-page:1]

代码：` + '`\\(x\\)`';

test("discussion renders LaTeX and preserves it after reload", async ({ page, request }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const imported = await request.post("/api/imports", { data: { arxivUrl: "https://arxiv.org/abs/2401.12345v2" } });
  expect(imported.status()).toBe(202);
  const importId = (await imported.json()).importRequest.id;
  await expect.poll(async () => {
    const result = await request.get(`/api/imports/${encodeURIComponent(importId)}`);
    return (await result.json()).jobs.at(-1)?.state;
  }).toBe("succeeded");
  const created = await request.post(`/api${paperPath}/conversations`, { data: {} });
  expect(created.status()).toBe(201);
  const { conversation } = await created.json();
  const endpoint = `/api/conversations/${encodeURIComponent(conversation.id)}`;
  // Use the real workspace and API, replacing only the assistant response fixture.
  const content = process.env.SCHOLARLOOM_MATH_RESPONSE
    ? JSON.parse(readFileSync(process.env.SCHOLARLOOM_MATH_RESPONSE, "utf8")).messages.at(-1).content
    : answer;
  const expectedDisplays = (content.match(/\\\[/g) ?? []).length;
  await page.route(`**${endpoint}`, async (route) => {
    const response = await route.fetch();
    const detail = await response.json();
    detail.messages = [{ id: "message:math-fixture", role: "assistant", content,
      inReplyToMessageId: null, citations: [], attempts: [], distillations: [] }];
    await route.fulfill({ response, json: detail });
  });
  await page.goto(`${paperPath}/conversations/${encodeURIComponent(conversation.id)}`);
  const body = page.locator(".conversation-markdown");
  await expect(body.locator(".katex-display")).toHaveCount(expectedDisplays);
  await expect(body.locator(".katex-error")).toHaveCount(0);
  await expect(body.locator(".katex-html").first()).toBeVisible();
  if (!process.env.SCHOLARLOOM_MATH_RESPONSE) {
    await expect(body.locator("code")).toHaveText(String.raw`\(x\)`);
    await expect(body.getByRole("button", { name: "p. 1", exact: true })).toBeVisible();
    await expect(body.getByRole("link", { name: "参考" })).toHaveAttribute("href", "https://example.test/");
  }
  await page.reload();
  await expect(body.locator(".katex-display")).toHaveCount(expectedDisplays);
  await expect(body.locator(".katex-error")).toHaveCount(0);
  await page.screenshot({ path: process.env.SCHOLARLOOM_MATH_RESPONSE
    ? join(tmpdir(), "scholarloom-math-verified.png") : "output/playwright/math/verified.png" });
  expect(errors).toEqual([]);
});
