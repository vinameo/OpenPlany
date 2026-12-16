import { E2E_PASSWORD } from "./deviceUsers";
import {
  expect,
  expectNoHorizontalScroll,
  signIn,
  test,
  uniqueSuffix,
} from "./fixtures";

test("TC14: active AI agent shows Connected heartbeat and plain-language loop alert with details and revoke", async ({
  page,
  deviceEmail,
}) => {
  const suffix = uniqueSuffix();
  const slug = `ws-hb-${suffix}`;
  const keyName = `Loop Key ${suffix}`;
  const emailPrefix = deviceEmail.split("@")[0]!.replace(/[^a-z0-9]+/g, "-");
  const expectedHandle = `${emailPrefix}.loop-probe-${suffix}`;
  const atHandleText = `@${expectedHandle}`;
  const atHandle = new RegExp(`@${expectedHandle.replaceAll(".", "\\.")}`);

  await signIn(page, deviceEmail);
  await expect(
    page.getByRole("button", { name: /^Account menu/ }),
  ).toBeVisible();

  // Workspace + project through the UI
  await page.goto("/create-workspace");
  await expect(
    page.getByRole("heading", { name: "Create your workspace" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Name your workspace" })
    .fill(`Heartbeat ${suffix}`);
  await page
    .getByRole("textbox", { name: "Set your workspace's URL" })
    .fill(slug);
  await expect(page.getByText("✓ Available")).toBeVisible();
  await page
    .getByRole("combobox", { name: "How many people will use this workspace?" })
    .click();
  await page.getByRole("option", { name: "2-10" }).click();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/${slug}$`));

  await page.getByRole("button", { name: "Add project" }).click();
  const projectDialog = page.getByRole("dialog");
  await projectDialog
    .getByRole("textbox", { name: "Project name" })
    .fill("Mobile Launch");
  await expect(
    projectDialog.getByRole("textbox", { name: "Project ID" }),
  ).toHaveValue("ML");
  await projectDialog.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Project created")).toBeVisible();
  const projectPath = await page
    .getByRole("table", { name: "Projects" })
    .getByRole("link", { name: "Mobile Launch" })
    .getAttribute("href");
  expect(projectPath).toBeTruthy();

  // Personal agent + one connection key
  await page.goto("/ai-agents");
  await expect(page.getByRole("heading", { name: /AI Agents/ })).toBeVisible();
  await page.getByRole("button", { name: "Add AI Agent" }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog
    .getByRole("textbox", { name: "Display name" })
    .fill(`Loop Probe ${suffix}`);
  await expect(
    createDialog.getByRole("textbox", { name: "Handle" }),
  ).toHaveValue(expectedHandle);
  await createDialog.getByRole("button", { name: "Create AI agent" }).click();
  await expect(createDialog).toBeHidden();
  await page.getByRole("button", { name: atHandle }).click();
  await expect(page).toHaveURL(/\/ai-agents\//);
  const agentDetailUrl = page.url();

  const keysPanel = page.locator('[data-slot="agent-connection-keys"]');
  await keysPanel
    .getByRole("button", { name: "+ Create connection key" })
    .click();
  const modal = page.getByRole("dialog");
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
  const prefix = rawToken.slice(0, 15);
  await modal.getByRole("button", { name: "Done" }).click();
  await expect(modal).toBeHidden();

  // Allow the agent in ML via the project header Manage modal
  await page.goto(projectPath!);
  await page.getByRole("button", { name: "Manage AI Agents" }).click();
  const manageDialog = page.getByRole("dialog");
  await manageDialog
    .getByRole("button", { name: `Add ${atHandleText} to this project` })
    .click();
  await expect(page.getByText(`Added ${atHandleText} to ML`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(manageDialog).toBeHidden();

  // Six identical 400 VALIDATION_ERROR calls with the PAT trip the breaker.
  const statuses = await page.evaluate(
    async ({ workspaceSlug, token }) => {
      const results: number[] = [];
      for (let index = 0; index < 6; index += 1) {
        const response = await fetch(
          `/api/workspaces/${workspaceSlug}/projects/ML/work-items`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          },
        );
        results.push(response.status);
      }
      return results;
    },
    { workspaceSlug: slug, token: rawToken },
  );
  expect(statuses).toEqual([400, 400, 400, 400, 400, 400]);

  // List View shows the green Connected dot and the rose loop pill.
  await page.goto("/ai-agents");
  await expect(page.getByRole("heading", { name: /AI Agents/ })).toBeVisible();
  const agentCard = page.getByRole("button", { name: atHandle });
  await expect(agentCard.getByText("Connected")).toBeVisible();
  await expect(agentCard.getByText("Loop check needed")).toBeVisible();
  await expect(page.getByText("1 agent needs a loop check")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Detail View renders the plain-language banner with collapsed technical details.
  await agentCard.click();
  await expect(
    page.getByText("AI Agent is stuck in a failing request loop"),
  ).toBeVisible();
  await expect(
    page.getByText(/OpenPlany paused it for 60 seconds/),
  ).toBeVisible();
  await expect(page.getByText("VALIDATION_ERROR")).toHaveCount(0);
  await expect(
    page.getByText("/workspaces/:slug/projects/:identifier/work-items"),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Technical details" }).click();
  await expect(page.getByText("VALIDATION_ERROR")).toBeVisible();
  await expect(
    page.getByText("/workspaces/:slug/projects/:identifier/work-items"),
  ).toBeVisible();
  await expect(page.getByText(prefix).first()).toBeVisible();
  await expectNoHorizontalScroll(page);

  // TC08: admin Looping chip shows the server loopingCount and filters rows.
  // Search to this agent so parallel device projects cannot change the count.
  await page.goto("/admin/ai-agents");
  await expect(page.getByRole("heading", { name: "AI Agents" })).toBeVisible();
  await page
    .getByRole("textbox", { name: "Search AI agents" })
    .fill(expectedHandle);
  const loopingChip = page.getByRole("button", {
    name: /Show only looping AI agents \(1\)/,
  });
  await expect(loopingChip).toBeVisible();
  await loopingChip.click();
  await expect(page).toHaveURL(/looping=1/);
  await expect(page.getByRole("row", { name: atHandle })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Back to Detail View: revoke the failing key immediately.
  await page.goto(agentDetailUrl);
  await expect(
    page.getByText("AI Agent is stuck in a failing request loop"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Revoke failing key" }).click();
  const alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Revoke key", exact: true }).click();
  await expect(alert).toBeHidden();
  await expect(
    page.getByText("AI Agent is stuck in a failing request loop"),
  ).toHaveCount(0);

  // Admin directory exposes the Looping chip next to All and Paused, and the
  // count drops to 0 immediately after the PAT revoke invalidates adminAll().
  await page.goto("/admin/ai-agents");
  await expect(page.getByRole("heading", { name: "AI Agents" })).toBeVisible();
  await page
    .getByRole("textbox", { name: "Search AI agents" })
    .fill(expectedHandle);
  await expect(
    page.getByRole("button", { name: /Show only looping AI agents \(0\)/ }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});
