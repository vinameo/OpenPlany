import { expect, test as base, type Page } from "@playwright/test";
import { DEVICE_USERS, E2E_PASSWORD } from "./deviceUsers";

export { expect };

interface DeviceFixtures {
  /** The instance admin seeded for this device project. */
  deviceEmail: string;
  /** True on the phone projects (iphone-web, android-web). */
  isPhone: boolean;
}

export const test = base.extend<DeviceFixtures>({
  deviceEmail: async ({}, use, testInfo) => {
    const email = DEVICE_USERS[testInfo.project.name];
    if (email === undefined) {
      throw new Error(`No device user for project "${testInfo.project.name}"`);
    }
    await use(email);
  },
  isPhone: async ({ isMobile }, use) => {
    await use(isMobile);
  },
});

export async function signIn(
  page: Page,
  email: string,
  password: string = E2E_PASSWORD,
): Promise<void> {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** The page must fit the device width: no sideways scrolling on phones. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "page is wider than the screen").toBeLessThanOrEqual(0);
}

/** Opens the sidebar, which is a drawer behind a button on phones. */
export async function openSidebar(page: Page, isPhone: boolean): Promise<void> {
  if (isPhone) await page.getByRole("button", { name: "Open sidebar" }).click();
}

/** A short suffix that keeps names unique across runs and retries. */
export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}
