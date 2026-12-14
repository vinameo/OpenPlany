import {
  expect,
  expectNoHorizontalScroll,
  signIn,
  test,
  uniqueSuffix,
} from "./fixtures";

test("TC05, TC07, TC08, TC10: employee creates a two-field AI agent, opens Detail View, pauses and undoes", async ({
  page,
  deviceEmail,
  isPhone,
}) => {
  const suffix = uniqueSuffix();
  const emailPrefix = deviceEmail.split("@")[0]!.replace(/[^a-z0-9]+/g, "-");
  const displayName = `Claude Code trên ${suffix}`;
  const expectedHandle = `${emailPrefix}.claude-code-tren-${suffix}`;
  const atHandle = new RegExp(`@${expectedHandle.replaceAll(".", "\\.")}`);

  await signIn(page, deviceEmail);
  await expect(
    page.getByRole("button", { name: /^Account menu/ }),
  ).toBeVisible();

  await page.goto("/ai-agents");
  await expect(page.getByRole("heading", { name: /AI Agents/ })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expect(
    page.getByRole("link", { name: "Back to workspace" }),
  ).toBeVisible();
  if (isPhone) {
    const heading = page.getByRole("heading", { name: "Your AI Agents" });
    await expect(heading).toBeVisible();
    const box = await heading.boundingBox();
    const viewport = page.viewportSize();
    expect(box, "page heading has a layout box").not.toBeNull();
    expect(viewport, "phone project has a viewport").not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);

    const navSelect = page.getByRole("combobox", { name: /Account menu/ });
    await expect(navSelect).toBeVisible();
    await navSelect.click();
    for (const label of [
      "Edit profile",
      "Change password",
      "AI Agents",
      "Admin · AI Agents",
    ]) {
      await expect(
        page.getByRole("option", { name: label, exact: true }),
      ).toBeVisible();
    }
    await page.keyboard.press("Escape");
  }
  await expect(page.getByText("Active AI Agents")).toBeVisible();
  await expect(page.getByText("Computer Connection Keys")).toBeVisible();
  await expect(page.getByText("Operational Status")).toBeVisible();

  await page.getByRole("button", { name: "Add AI Agent" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("textbox", { name: "Display name" }),
  ).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Handle" })).toBeVisible();
  await expect(dialog.getByRole("combobox")).toHaveCount(0);

  await dialog.getByRole("textbox", { name: "Display name" }).fill(displayName);
  await expect(dialog.getByRole("textbox", { name: "Handle" })).toHaveValue(
    expectedHandle,
  );
  await dialog.getByRole("button", { name: "Create AI agent" }).click();
  await expect(dialog).toBeHidden();

  const agentButton = page.getByRole("button", { name: atHandle });
  await expect(agentButton).toBeVisible();
  await agentButton.click();

  await expect(page).toHaveURL(/\/ai-agents\//);
  await expect(
    page.getByRole("link", { name: "Back to AI Agents" }),
  ).toBeVisible();
  await expect(
    page.locator('[data-slot="agent-connection-keys"]'),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Authorized Projects" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.getByRole("button", { name: "Pause Agent" }).click();
  await expect(page.getByText(`Paused @${expectedHandle}`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Pause Agent" })).toBeEnabled();
  await expectNoHorizontalScroll(page);
});
