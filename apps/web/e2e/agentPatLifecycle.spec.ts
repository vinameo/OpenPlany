import type { Page } from "@playwright/test";
import { E2E_PASSWORD } from "./deviceUsers";
import {
  expect,
  expectNoHorizontalScroll,
  signIn,
  test,
  uniqueSuffix,
} from "./fixtures";

/**
 * Mints one connection key through the UI and returns the raw `op_pat_`
 * secret read from the modal's raw-key disclosure (never the clipboard).
 */
async function mintConnectionKey(
  page: Page,
  deviceEmail: string,
  suffix: string,
  keyName: string,
): Promise<string> {
  const emailPrefix = deviceEmail.split("@")[0]!.replace(/[^a-z0-9]+/g, "-");
  const expectedHandle = `${emailPrefix}.pat-runner-${suffix}`;

  await page.goto("/ai-agents");
  await expect(page.getByRole("heading", { name: /AI Agents/ })).toBeVisible();
  await page.getByRole("button", { name: "Add AI Agent" }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog
    .getByRole("textbox", { name: "Display name" })
    .fill(`PAT Runner ${suffix}`);
  await expect(
    createDialog.getByRole("textbox", { name: "Handle" }),
  ).toHaveValue(expectedHandle);
  await createDialog.getByRole("button", { name: "Create AI agent" }).click();
  await expect(createDialog).toBeHidden();

  await page
    .getByRole("button", {
      name: new RegExp(`@${expectedHandle.replaceAll(".", "\\.")}`),
    })
    .click();
  await expect(page).toHaveURL(/\/ai-agents\//);

  const keysPanel = page.locator('[data-slot="agent-connection-keys"]');
  await keysPanel
    .getByRole("button", { name: "+ Create connection key" })
    .click();
  const modal = page.getByRole("dialog");
  await expect(modal.getByText("Create connection key")).toBeVisible();

  await modal.getByRole("textbox", { name: "Device name" }).fill(keyName);
  await modal
    .getByRole("textbox", { name: "Current password" })
    .fill(E2E_PASSWORD);
  await modal.getByRole("button", { name: "Create key" }).click();

  await expect(modal.getByText("Connect your AI tool")).toBeVisible();
  await modal.getByRole("button", { name: "Or view raw op_pat_ key" }).click();
  const rawText = modal.getByText(/^op_pat_[A-Za-z0-9_-]{43}$/);
  await expect(rawText).toBeVisible();
  const rawToken = (await rawText.textContent()) ?? "";

  await modal.getByRole("button", { name: "Done" }).click();
  await expect(modal).toBeHidden();
  return rawToken;
}

test("TC17 & TC18: employee mints a connection key, copies the MCP JSON, closes the one-time modal, and revokes it via the passwordless alertdialog", async ({
  page,
  deviceEmail,
  isPhone,
}) => {
  const suffix = uniqueSuffix();
  const keyName = `MacBook Pro ${suffix}`;

  await signIn(page, deviceEmail);
  await expect(
    page.getByRole("button", { name: /^Account menu/ }),
  ).toBeVisible();

  // Sponsor the agent this key belongs to.
  await page.goto("/ai-agents");
  await expect(page.getByRole("heading", { name: /AI Agents/ })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Add AI Agent" }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog
    .getByRole("textbox", { name: "Display name" })
    .fill(`PAT Lifecycle ${suffix}`);
  await createDialog.getByRole("button", { name: "Create AI agent" }).click();
  await expect(createDialog).toBeHidden();

  const emailPrefix = deviceEmail.split("@")[0]!.replace(/[^a-z0-9]+/g, "-");
  const expectedHandle = `${emailPrefix}.pat-lifecycle-${suffix}`;
  await page
    .getByRole("button", {
      name: new RegExp(`@${expectedHandle.replaceAll(".", "\\.")}`),
    })
    .click();
  await expect(page).toHaveURL(/\/ai-agents\//);

  // The connection-keys panel starts empty at 0/2.
  const keysPanel = page.locator('[data-slot="agent-connection-keys"]');
  await expect(keysPanel).toBeVisible();
  await expect(keysPanel.getByText("Computer Connection Keys")).toBeVisible();
  await expect(keysPanel.getByText("0 / 2")).toBeVisible();
  await expect(keysPanel.getByText("No connection keys yet")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Step 1: device name, 90-day recommended default, Re-authentication.
  await keysPanel
    .getByRole("button", { name: "+ Create connection key" })
    .click();
  const modal = page.getByRole("dialog");
  await expect(modal.getByText("Create connection key")).toBeVisible();
  const nameInput = modal.getByRole("textbox", { name: "Device name" });
  const passwordInput = modal.getByRole("textbox", {
    name: "Current password",
  });
  await expect(modal.getByRole("combobox", { name: "Expires in" })).toHaveValue(
    "90",
  );

  // The eye toggle reveals and re-hides the password (accessible-authentication).
  await passwordInput.fill("definitely-not-the-password");
  await modal.getByRole("button", { name: "Show password" }).click();
  await expect(passwordInput).toHaveAttribute("type", "text");
  await modal.getByRole("button", { name: "Hide password" }).click();
  await expect(passwordInput).toHaveAttribute("type", "password");

  // Wrong password: inline error, inputs preserved, cleared on edit.
  await nameInput.fill(keyName);
  await passwordInput.fill("definitely-not-the-password");
  await modal.getByRole("button", { name: "Create key" }).click();
  await expect(
    modal.getByText("Your current password is incorrect."),
  ).toBeVisible();
  // keep-input-on-error: the device name and preset survive the failed submit.
  await expect(nameInput).toHaveValue(keyName);
  await expect(modal.getByRole("combobox", { name: "Expires in" })).toHaveValue(
    "90",
  );

  // error-clears-on-fix + the correct step-up password.
  await passwordInput.fill(E2E_PASSWORD);
  await expect(
    modal.getByText("Your current password is incorrect."),
  ).toBeHidden();
  await modal.getByRole("button", { name: "Create key" }).click();

  // Step 2 inside the SAME dialog: one-time MCP config.
  await expect(modal.getByText("Connect your AI tool")).toBeVisible();
  await expect(
    modal.getByText(
      "Copy the configuration now — OpenPlany will never show this key again.",
    ),
  ).toBeVisible();
  await modal
    .getByRole("button", { name: "Copy MCP configuration (JSON)" })
    .click();

  await modal.getByRole("button", { name: "Or view raw op_pat_ key" }).click();
  const rawText = modal.getByText(/^op_pat_[A-Za-z0-9_-]{43}$/);
  await expect(rawText).toBeVisible();
  const rawToken = (await rawText.textContent()) ?? "";
  const prefix = rawToken.slice(0, 15);
  await modal.getByRole("button", { name: "Copy raw key" }).click();

  // Close: the one-time secret leaves memory; only the 15-char prefix stays.
  await modal.getByRole("button", { name: "Done" }).click();
  await expect(modal).toBeHidden();
  await expect(page.getByText(rawToken)).toHaveCount(0);
  await expect(keysPanel.getByText("1 / 2")).toBeVisible();
  await expect(keysPanel.getByText(keyName)).toBeVisible();
  await expect(keysPanel.getByText(prefix)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Passwordless revoke: the specific alertdialog names device and prefix.
  await keysPanel
    .getByRole("button", { name: `Revoke key ${keyName} (${prefix})` })
    .click();
  let alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await expect(alert.getByText(`Revoke key "${keyName}"?`)).toBeVisible();
  await expect(
    alert.getByText(`The key ${prefix} stops working immediately.`),
  ).toBeVisible();

  // Keep dismisses without revoking.
  await alert.getByRole("button", { name: "Keep" }).click();
  await expect(alert).toBeHidden();
  await expect(keysPanel.getByText("1 / 2")).toBeVisible();

  // Confirm: 1-click revoke, zero password prompt.
  await keysPanel
    .getByRole("button", { name: `Revoke key ${keyName} (${prefix})` })
    .click();
  alert = page.getByRole("alertdialog");
  await expect(
    alert.getByRole("textbox", { name: "Current password" }),
  ).toHaveCount(0);
  await alert.getByRole("button", { name: "Revoke key", exact: true }).click();
  await expect(alert).toBeHidden();

  await expect(keysPanel.getByText("0 / 2")).toBeVisible();
  await expect(page.getByText(`Revoked key "${keyName}"`)).toBeVisible();

  // The revoked key collapses into the archived disclosure with attribution.
  await keysPanel.getByRole("button", { name: "View 1 archived key" }).click();
  await expect(keysPanel.getByText("Revoked by you")).toBeVisible();
  await expect(keysPanel.getByText(keyName)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Phones use the same panels through the drawer shell.
  if (isPhone) {
    await expect(
      page.getByRole("combobox", { name: /Account menu/ }),
    ).toBeVisible();
  }
});

test("TC19: instance admin pastes a leaked op_pat_ into the Smart Search and emergency-revokes it", async ({
  page,
  deviceEmail,
}) => {
  const suffix = uniqueSuffix();
  const keyName = `Leaked Key ${suffix}`;

  await signIn(page, deviceEmail);
  await expect(
    page.getByRole("button", { name: /^Account menu/ }),
  ).toBeVisible();

  // Seed the leak: mint a key whose raw secret only the UI ever showed.
  const rawToken = await mintConnectionKey(page, deviceEmail, suffix, keyName);
  expect(rawToken).toMatch(/^op_pat_[A-Za-z0-9_-]{43}$/);
  const prefix = rawToken.slice(0, 15);
  const emailPrefix = deviceEmail.split("@")[0]!.replace(/[^a-z0-9]+/g, "-");
  const expectedHandle = `${emailPrefix}.pat-runner-${suffix}`;

  await page.goto("/admin/ai-agents");
  await expect(page.getByRole("heading", { name: "AI Agents" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Pasting the full 50-char secret: only the 15-char prefix leaves the input.
  const search = page.getByRole("textbox", { name: "Search AI agents" });
  const tokensRequest = page.waitForRequest(
    (request) =>
      request.method() === "GET" &&
      request.url().includes("/api/admin/ai-agents/tokens?prefix="),
  );
  await search.fill(rawToken);
  await expect(search).toHaveValue(prefix);
  const request = await tokensRequest;
  const requestPrefix = new URL(request.url()).searchParams.get("prefix");
  expect(requestPrefix).toBe(prefix);
  expect(requestPrefix).toHaveLength(15);

  // The Leaked Key Match incident card above the directory table.
  const leakedCard = page.locator('[data-slot="leaked-key-match"]');
  await expect(leakedCard.getByText("Leaked key match")).toBeVisible();
  await expect(leakedCard.getByText(keyName)).toBeVisible();
  await expect(leakedCard.getByText(prefix)).toBeVisible();
  await expect(leakedCard.getByText(`@${expectedHandle}`)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Emergency Revoke through the passwordless alertdialog.
  await leakedCard.getByRole("button", { name: "Emergency Revoke" }).click();
  const alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await expect(
    alert.getByText(`Emergency revoke key "${keyName}"?`),
  ).toBeVisible();
  await expect(
    alert.getByRole("textbox", { name: "Current password" }),
  ).toHaveCount(0);
  await alert
    .getByRole("button", { name: "Emergency Revoke", exact: true })
    .click();
  await expect(alert).toBeHidden();

  await expect(
    page.getByText(`Emergency revoked key "${keyName}"`),
  ).toBeVisible();
  await expect(leakedCard.getByText("Revoked", { exact: true })).toBeVisible();
  await expect(
    leakedCard.getByRole("button", { name: "Emergency Revoke" }),
  ).toHaveCount(0);

  // The admin surface exposes zero PAT creation UI.
  await expect(
    page.getByRole("button", { name: /create.*connection key/i }),
  ).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});
