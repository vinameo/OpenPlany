import {
  expect,
  expectNoHorizontalScroll,
  signIn,
  test,
  uniqueSuffix,
} from "./fixtures";

test("TC11, TC13, TC14, TC16: employee manages AI agents from the project header, project settings, and admin directory", async ({
  page,
  deviceEmail,
  isPhone,
}) => {
  const suffix = uniqueSuffix();
  const slug = `ws-ai-${suffix}`;
  const handle = `dev.mng-${suffix}`;
  const atHandleText = `@${handle}`;
  const atHandle = new RegExp(`@${handle.replaceAll(".", "\\.")}`);

  await signIn(page, deviceEmail);
  await expect(
    page.getByRole("button", { name: /^Account menu/ }),
  ).toBeVisible();

  // Workspace + project created through the UI
  await page.goto("/create-workspace");
  await expect(
    page.getByRole("heading", { name: "Create your workspace" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Name your workspace" })
    .fill(`AI Co ${suffix}`);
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
  const projectLink = page
    .getByRole("table", { name: "Projects" })
    .getByRole("link", { name: "Mobile Launch" });
  await expect(projectLink).toBeVisible();
  const projectPath = await projectLink.getAttribute("href");
  expect(projectPath).toBeTruthy();

  // Personal agent created through the two-field modal
  await page.goto("/ai-agents");
  await expect(page.getByRole("heading", { name: /AI Agents/ })).toBeVisible();
  await page.getByRole("button", { name: "Add AI Agent" }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog.getByRole("textbox", { name: "Handle" }).fill(handle);
  await createDialog
    .getByRole("textbox", { name: "Display name" })
    .fill(`Manage Probe ${suffix}`);
  await createDialog.getByRole("button", { name: "Create AI agent" }).click();
  await expect(createDialog).toBeHidden();

  // TC16: addable project button carries a project-specific aria-label
  await page.getByRole("button", { name: atHandle }).click();
  await expect(
    page.getByRole("heading", { name: "Authorized Projects" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(
    page
      .locator('[class*="addProjectRow"]')
      .filter({ hasText: `ML · AI Co ${suffix}` })
      .getByRole("button", { name: `Add ${atHandleText} to ML` }),
  ).toBeVisible();

  // ProjectPageHeader Manage AI Agents modal: add, remove, Undo
  await page.goto(projectPath!);
  const manageButton = page.getByRole("button", { name: "Manage AI Agents" });
  await expect(manageButton).toBeVisible();
  await expectNoHorizontalScroll(page);
  if (isPhone) {
    // TC16: mobile trigger upgraded from size="md" (28px) to size="lg" (34px)
    const box = await manageButton.boundingBox();
    expect(
      box,
      "mobile Manage AI Agents trigger has a layout box",
    ).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(34);
    expect(box!.height).toBeGreaterThanOrEqual(34);
  }
  // Phones: the control collapses to an icon-only button that keeps its
  // accessible name, and the current breadcrumb item keeps its full text
  // instead of being squeezed to ellipsis by the header actions (TC11).
  if (isPhone) {
    const currentCrumb = page
      .getByRole("navigation", { name: "Breadcrumb" })
      .locator("[aria-current='page']");
    await expect(currentCrumb).toBeVisible();
    const crumbIntact = await currentCrumb.evaluate(
      (el) => el.scrollWidth <= el.clientWidth,
    );
    expect(crumbIntact, "current breadcrumb item must not be truncated").toBe(
      true,
    );
  }
  // Reachable by its accessible name on every device (icon-only on phones).
  await manageButton.click();

  const manageDialog = page.getByRole("dialog");
  await expect(
    manageDialog.getByRole("heading", { name: "Manage AI Agents" }),
  ).toBeVisible();
  await expect(manageDialog.getByText(atHandleText)).toBeVisible();

  await manageDialog
    .getByRole("button", { name: `Add ${atHandleText} to this project` })
    .click();
  await expect(page.getByText(`Added ${atHandleText} to ML`)).toBeVisible();

  const removeButton = manageDialog.getByRole("button", {
    name: `Remove ${atHandleText} from this project`,
  });
  await expect(removeButton).toBeVisible();
  await removeButton.click();
  await expect(page.getByText(`Removed ${atHandleText} from ML`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(
    manageDialog.getByRole("button", {
      name: `Remove ${atHandleText} from this project`,
    }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(manageDialog).toBeHidden();

  // Project Settings -> AI Agents: Block + Undo
  await page.goto(`${projectPath}/settings/ai-agents`);
  await expect(page.getByText(atHandleText)).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: `Block ${atHandleText}` }).click();
  await expect(
    page.getByText(`Blocked ${atHandleText} in this project`),
  ).toBeVisible();
  // TC16: the status badge wraps without ellipsis clipping on narrow phones
  const blockedBadge = page
    .getByText("Blocked by Project Admin", { exact: true })
    .locator(
      "xpath=ancestor-or-self::*[contains(@class,'mantine-Badge-root')]",
    );
  await expect(blockedBadge).toBeVisible();
  const badgeMetrics = await blockedBadge.evaluate((el) => {
    const label = el.querySelector(".mantine-Badge-label");
    return {
      whiteSpace: label ? getComputedStyle(label).whiteSpace : "",
      clipped: el.scrollWidth - el.clientWidth,
    };
  });
  expect(badgeMetrics.whiteSpace).toBe("normal");
  expect(badgeMetrics.clipped).toBeLessThanOrEqual(1);
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(
    page.getByRole("button", { name: `Block ${atHandleText}` }),
  ).toBeVisible();

  // Admin directory: unified Smart Search + 1-click Deactivate
  await page.goto("/admin/ai-agents");
  await expect(page.getByRole("heading", { name: "AI Agents" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole("textbox", { name: "Search AI agents" }).fill(handle);
  const adminRow = page.getByRole("row", { name: atHandle });
  await expect(adminRow).toBeVisible();
  await page
    .getByRole("button", { name: `Deactivate ${atHandleText}` })
    .click();
  await expect(
    page.getByRole("button", { name: `Activate ${atHandleText}` }),
  ).toBeVisible();
});
