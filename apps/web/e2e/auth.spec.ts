import {
  expect,
  expectNoHorizontalScroll,
  signIn,
  test,
  uniqueSuffix,
} from "./fixtures";

test.describe("sign in", () => {
  test("rejects a wrong password and stays on the sign-in page", async ({
    page,
  }) => {
    // An unknown email, so the failure never counts toward a seeded user's lockout.
    await signIn(
      page,
      `nobody-${uniqueSuffix()}@example.com`,
      "wrong-password-1",
    );

    await expect(page.getByText("Incorrect email or password")).toBeVisible();
    await expect(page).toHaveURL(/\/sign-in/);
    await expectNoHorizontalScroll(page);
  });

  test("signs in, keeps the session on reload, and signs out", async ({
    page,
    deviceEmail,
  }) => {
    const accountMenu = page.getByRole("button", { name: /^Account menu/ });

    await signIn(page, deviceEmail);
    await expect(accountMenu).toBeVisible();
    await expect(page).not.toHaveURL(/\/sign-in/);
    await expectNoHorizontalScroll(page);

    await page.reload();
    await expect(accountMenu).toBeVisible();

    await accountMenu.click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(
      page.getByRole("heading", { name: "Sign in to OpenPlany" }),
    ).toBeVisible();

    // The session is gone: a protected page sends you back to sign in.
    await page.goto("/");
    await expect(page).toHaveURL(/\/sign-in/);
  });
});
