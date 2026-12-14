import type { TFunction } from "i18next";
import type { MessageKey, ProjectRole } from "@repo/contracts";

const ROLE_OPTION_KEYS: Record<ProjectRole, MessageKey> = {
  viewer: "aiAgent:roleOption.viewer",
  commenter: "aiAgent:roleOption.commenter",
  contributor: "aiAgent:roleOption.contributor",
  admin: "aiAgent:roleOption.admin",
};

/** Plain-language role option label translated at render time (PS9). */
export function aiAgentRoleOptionLabel(
  t: TFunction,
  role: ProjectRole,
): string {
  return t(ROLE_OPTION_KEYS[role]);
}
