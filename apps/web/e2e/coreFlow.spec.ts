import {
  expect,
  expectNoHorizontalScroll,
  openSidebar,
  signIn,
  test,
  uniqueSuffix,
} from "./fixtures";

test("creates a workspace, a project and a work item", async ({
  page,
  deviceEmail,
  isPhone,
}) => {
  const slug = `ws-${uniqueSuffix()}`;
  const workspaceName = `Device ${slug}`;

  await signIn(page, deviceEmail);
  await expect(
    page.getByRole("button", { name: /^Account menu/ }),
  ).toBeVisible();

  // Workspace
  await page.goto("/create-workspace");
  await expect(
    page.getByRole("heading", { name: "Create your workspace" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page
    .getByRole("textbox", { name: "Name your workspace" })
    .fill(workspaceName);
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
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(page.getByText("No projects yet")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Project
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
  await expectNoHorizontalScroll(page);

  await projectLink.click();
  await expect(page).toHaveURL(new RegExp(`/${slug}/projects/ML$`));

  // Work item
  await openSidebar(page, isPhone);
  await page.getByRole("button", { name: "New work item" }).click();
  const workItemDialog = page.getByRole("dialog", {
    name: "Create new work item",
  });
  await expect(workItemDialog).toBeVisible();
  await expectNoHorizontalScroll(page);
  await workItemDialog
    .getByRole("textbox", { name: "Title" })
    .fill("Check checkout on phones");
  await workItemDialog.getByRole("button", { name: "Save" }).click();

  await expect(page.getByText("ML-1 created")).toBeVisible();
  await expect(workItemDialog).toBeHidden();
});
