import type { TFunction } from "i18next";
import {
  AGENT_PAT_ERROR_CODES,
  PAT_ADMIN_SEARCH_PREFIX_MIN,
  PAT_EXPIRES_DAYS_MAX,
  PAT_EXPIRES_DAYS_MIN,
  PAT_MAX_ACTIVE_PER_AGENT,
  PAT_NAME_MAX,
  isValidAgentPatName,
  normalizeAgentPatName,
} from "@repo/contracts";
import { ApiRequestError, retryAfterMinutes } from "../../lib/apiClient";

export type AgentPatErrorField =
  "name" | "expiresInDays" | "currentPassword" | null;

export interface MappedAgentPatError {
  field: AgentPatErrorField;
  message: string;
}

/** Client-side validation for a PAT device name (TC01/TC02 boundaries, L9). */
export function agentPatNameError(t: TFunction, raw: string): string | null {
  const normalized = normalizeAgentPatName(raw);
  if (normalized.length === 0) {
    return t("agentPat:errors.nameRequired");
  }
  if (normalized.length > PAT_NAME_MAX) {
    return t("agentPat:errors.nameTooLong", { max: PAT_NAME_MAX });
  }
  if (!isValidAgentPatName(raw)) {
    return t("agentPat:errors.nameHiddenChars");
  }
  return null;
}

/**
 * Maps PAT API errors exclusively on `err.code` (PS3, PS5, L18) — never
 * `err.message` or bare HTTP status codes.
 */
export function mapAgentPatError(
  err: unknown,
  t: TFunction,
): MappedAgentPatError {
  if (err instanceof ApiRequestError) {
    switch (err.code) {
      case "CURRENT_PASSWORD_INCORRECT":
        return {
          field: "currentPassword",
          message: t("agentPat:errors.currentPasswordIncorrect"),
        };
      case "TOO_MANY_PASSWORD_ATTEMPTS":
        return {
          field: "currentPassword",
          message: t("agentPat:errors.tooManyPasswordAttempts", {
            count: retryAfterMinutes(err.retryAfterSeconds),
          }),
        };
      case AGENT_PAT_ERROR_CODES.PAT_ACTIVE_LIMIT_REACHED:
        return {
          field: null,
          message: t("agentPat:errors.activeLimitReached", {
            max: PAT_MAX_ACTIVE_PER_AGENT,
          }),
        };
      case AGENT_PAT_ERROR_CODES.AGENT_INACTIVE:
        return { field: null, message: t("agentPat:errors.agentInactive") };
      case AGENT_PAT_ERROR_CODES.PAT_NOT_FOUND:
        return { field: null, message: t("agentPat:errors.patNotFound") };
      case AGENT_PAT_ERROR_CODES.PAT_PREFIX_QUERY_TOO_SHORT:
        return {
          field: null,
          message: t("agentPat:errors.prefixQueryTooShort", {
            min: PAT_ADMIN_SEARCH_PREFIX_MIN,
          }),
        };
      case "VALIDATION_ERROR": {
        const nameMsg = err.fields.name?.trim();
        if (nameMsg !== undefined) {
          return {
            field: "name",
            message:
              nameMsg.length > 0
                ? nameMsg
                : t("agentPat:errors.nameHiddenChars"),
          };
        }
        const expiresInDaysMsg = err.fields.expiresInDays?.trim();
        if (expiresInDaysMsg !== undefined) {
          return {
            field: "expiresInDays",
            message:
              expiresInDaysMsg.length > 0
                ? expiresInDaysMsg
                : t("agentPat:errors.expiresInDaysInvalid", {
                    min: PAT_EXPIRES_DAYS_MIN,
                    max: PAT_EXPIRES_DAYS_MAX,
                  }),
          };
        }
        const currentPasswordMsg = err.fields.currentPassword?.trim();
        if (currentPasswordMsg !== undefined) {
          return {
            field: "currentPassword",
            message:
              currentPasswordMsg.length > 0
                ? currentPasswordMsg
                : t("agentPat:errors.currentPasswordRequired"),
          };
        }
        return { field: null, message: t("aiAgent:errors.genericSave") };
      }
      default:
        return { field: null, message: t("aiAgent:errors.genericSave") };
    }
  }

  return { field: null, message: t("aiAgent:errors.genericSave") };
}
