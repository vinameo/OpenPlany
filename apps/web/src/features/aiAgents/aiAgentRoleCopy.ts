import type { TFunction } from "i18next";
import {
  PROJECT_ROLES,
  PROJECT_ROLE_RANK,
  type MessageKey,
  type ProjectRole,
} from "@repo/contracts";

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

export interface AiAgentRoleOption {
  value: ProjectRole;
  label: string;
  disabled: boolean;
}

/** Role options capped at the signed-in employee's effective project role. */
export function aiAgentRoleOptions(
  t: TFunction,
  maxRole: ProjectRole,
): AiAgentRoleOption[] {
  return PROJECT_ROLES.map((role) => ({
    value: role,
    label: aiAgentRoleOptionLabel(t, role),
    disabled: PROJECT_ROLE_RANK[role] > PROJECT_ROLE_RANK[maxRole],
  }));
}
