/**
 * One instance admin per device project, seeded by the API script
 * prepareDeviceE2e on every run, so devices never share data or rate limits.
 * Throwaway users of the `<db>_e2e` database only.
 */
export const DEVICE_USERS: Record<string, string> = {
  "desktop-web": "desktop-web@example.com",
  "iphone-web": "iphone-web@example.com",
  "android-web": "android-web@example.com",
};

export const E2E_PASSWORD =
  process.env.E2E_USER_PASSWORD ?? "device-e2e-Password-1";
