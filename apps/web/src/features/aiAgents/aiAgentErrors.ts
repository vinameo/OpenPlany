import type { TFunction } from "i18next";
import { AI_AGENT_ERROR_CODES, MAX_AI_AGENTS_PER_OWNER } from "@repo/contracts";
import { ApiRequestError } from "../../lib/apiClient";

export type AiAgentErrorField = "handle" | "displayName" | null;

export interface MappedAiAgentError {
  field: AiAgentErrorField;
  message: string;
}

/**
 * Maps API errors exclusively on `err.code` (PS3, PS5, L18) — never `err.message` or bare HTTP status codes.
 */
export function mapAiAgentMutationError(
  err: unknown,
  t: TFunction,
): MappedAiAgentError {
  if (err instanceof ApiRequestError) {
    switch (err.code) {
      case AI_AGENT_ERROR_CODES.AGENT_HANDLE_TAKEN:
        return {
          field: "handle",
          message: t("aiAgent:errors.handleTaken"),
        };
      case AI_AGENT_ERROR_CODES.AGENT_HANDLE_INVALID:
        return {
          field: "handle",
          message: t("aiAgent:errors.handleInvalid"),
        };
      case AI_AGENT_ERROR_CODES.AGENT_QUOTA_EXCEEDED:
        return {
          field: null,
          message: t("aiAgent:errors.quotaExceeded", {
            max: MAX_AI_AGENTS_PER_OWNER,
          }),
        };
      case AI_AGENT_ERROR_CODES.AGENT_NOT_FOUND:
        return {
          field: null,
          message: t("aiAgent:errors.notFound"),
        };
      case AI_AGENT_ERROR_CODES.AGENT_SCOPE_EXCEEDS_OWNER_ROLE:
        return {
          field: null,
          message: t("aiAgent:errors.scopeExceedsOwnerRole"),
        };
      case AI_AGENT_ERROR_CODES.AGENT_BLOCKED_BY_PROJECT_ADMIN:
        return {
          field: null,
          message: t("aiAgent:errors.blockedByProjectAdmin"),
        };
      case AI_AGENT_ERROR_CODES.AGENT_DEACTIVATED_BY_ADMIN:
        return {
          field: null,
          message: t("aiAgent:errors.deactivatedByAdmin"),
        };
      case "TOO_MANY_ATTEMPTS":
        return {
          field: null,
          message: t("aiAgent:errors.tooManyWrites"),
        };
      case "VALIDATION_ERROR": {
        const handleMsg = err.fields.handle?.trim();
        if (handleMsg !== undefined) {
          return {
            field: "handle",
            message:
              handleMsg.length > 0
                ? handleMsg
                : t("aiAgent:errors.handleInvalid"),
          };
        }
        const displayNameMsg = err.fields.displayName?.trim();
        if (displayNameMsg !== undefined) {
          return {
            field: "displayName",
            message:
              displayNameMsg.length > 0
                ? displayNameMsg
                : t("aiAgent:errors.displayNameHiddenChars"),
          };
        }
        return {
          field: null,
          message: t("aiAgent:errors.genericSave"),
        };
      }
      default:
        return {
          field: null,
          message: t("aiAgent:errors.genericSave"),
        };
    }
  }

  return {
    field: null,
    message: t("aiAgent:errors.genericSave"),
  };
}
