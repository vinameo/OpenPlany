import {
  expect,
  expectNoHorizontalScroll,
  signIn,
  test,
  uniqueSuffix,
} from "./fixtures";

test("TC11 & TC12: instance admin holds an agent — owner sees the disabled control and badge, admin sees the hold with its time and lifts it via Activate", async ({
  page,
  deviceEmail,
}) => {
  const suffix = uniqueSuffix();
  const handle = `dev.hold-${suffix}`;
  const atHandle = new RegExp(`@${handle.replaceAll(".", "\\.")}`);

  await signIn(page, deviceEmail);
  await expect(
    page.getByRole("button", { name: /^Account menu/ }),
  ).toBeVisible();

  // Owner page: create the agent this flow will hold
  await page.goto("/ai-agents");
  await expect(page.getByRole("heading", { name: /AI Agents/ })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.getByRole("button", { name: "Add AI Agent" }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog.getByRole("textbox", { name: "Handle" }).fill(handle);
  await createDialog
    .getByRole("textbox", { name: "Display name" })
    .fill(`Hold Probe ${suffix}`);
  await createDialog.getByRole("button", { name: "Create AI agent" }).click();

  const agentButton = page.getByRole("button", { name: atHandle });
  await expect(agentButton).toBeVisible();
  await agentButton.click();
  await expect(page.getByRole("button", { name: "Pause Agent" })).toBeEnabled();

  // Admin page: the emergency deactivation stamps the hold
  await page.goto("/admin/ai-agents");
  await expect(page.getByRole("heading", { name: "AI Agents" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.getByRole("button", { name: `Deactivate @${handle}` }).click();

  const adminRow = page.getByRole("row", { name: atHandle });
  await expect(adminRow.getByText(/Admin hold/)).toBeVisible();
  await expect(
    adminRow.getByRole("button", { name: `Activate @${handle}` }),
  ).toBeVisible();

  // Owner page: the held agent shows the badge and cannot be reactivated
  await page.goto("/ai-agents");
  await expect(agentButton).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expect(agentButton).toContainText("Deactivated by Instance admin");
  await agentButton.click();
  const resumeButton = page.getByRole("button", { name: "Resume Agent" });
  await expect(resumeButton).toBeDisabled();

  // Admin page: Activate lifts the hold
  await page.goto("/admin/ai-agents");
  await adminRow.getByRole("button", { name: `Activate @${handle}` }).click();
  await expect(
    adminRow.getByRole("button", { name: `Deactivate @${handle}` }),
  ).toBeVisible();
  await expect(adminRow.getByText(/Admin hold/)).toHaveCount(0);

  // Owner page: the agent is active and the owner toggles freely again
  await page.goto("/ai-agents");
  await expect(agentButton).not.toContainText("Deactivated by Instance admin");
  await agentButton.click();
  await expect(page.getByRole("button", { name: "Pause Agent" })).toBeEnabled();
});
