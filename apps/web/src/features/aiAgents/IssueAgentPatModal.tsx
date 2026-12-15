import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Group,
  Modal,
  NativeSelect,
  PasswordInput,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  AGENT_PAT_ERROR_CODES,
  PAT_EXPIRES_DAYS_DEFAULT,
  PAT_EXPIRES_DAYS_MAX,
  PAT_EXPIRES_DAYS_MIN,
  PAT_EXPIRES_PRESETS,
  buildOpenPlanyMcpConfigSnippet,
  isValidPatExpiresInDays,
  normalizeAgentPatName,
  type MyAiAgentResponse,
} from "@repo/contracts";
import { ApiRequestError } from "../../lib/apiClient";
import { agentPatNameError, mapAgentPatError } from "./agentPatErrors";
import { aiAgentApi } from "./api/aiAgentApi";
import { aiAgentKeys, applyIssuedAgentPatToCache } from "./api/aiAgentQueries";
import classes from "./IssueAgentPatModal.module.css";

export interface IssueAgentPatModalProps {
  opened: boolean;
  agent: MyAiAgentResponse;
  onClose: () => void;
}

/** `30/60/90/180/365`-day presets; `90` carries the Recommended marker. */
function expirationOptionLabel(
  t: ReturnType<typeof useTranslation>["t"],
  days: number,
): string {
  const label = t("agentPat:modal.expirationOption", { count: days });
  return days === PAT_EXPIRES_DAYS_DEFAULT
    ? `${label} — ${t("agentPat:modal.expirationRecommended")}`
    : label;
}

/**
 * Step-up minting modal (design §4). Step 1 confirms the device name, an
 * expiration preset and the owner's current password; the `201 Created`
 * response then transitions *inside the same dialog* (`closeOnClickOutside={false}`)
 * to the one-time connection step whose primary CTA copies the Remote HTTP MCP
 * JSON config for `<origin>/api/mcp`. The `rawToken` lives strictly in this
 * component's ephemeral state — it is stripped before any TanStack Query cache
 * update and zeroed immediately on close (and destroyed on unmount).
 */
export function IssueAgentPatModal({
  opened,
  agent,
  onClose,
}: IssueAgentPatModalProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const mcpClipboard = useClipboard({ timeout: 2400 });
  const rawClipboard = useClipboard({ timeout: 2400 });

  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number>(
    PAT_EXPIRES_DAYS_DEFAULT,
  );
  const [currentPassword, setCurrentPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [expiresError, setExpiresError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formAlert, setFormAlert] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** The one-time secret: the only place it is ever held. */
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [rawVisible, setRawVisible] = useState(false);

  /** Memory hygiene: zero the secret before leaving either step. */
  function handleClose() {
    setRawToken(null);
    setRawVisible(false);
    onClose();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || rawToken !== null) {
      return;
    }
    setNameError(null);
    setExpiresError(null);
    setPasswordError(null);
    setFormAlert(null);

    const nameProblem = agentPatNameError(t, name);
    if (nameProblem !== null) {
      setNameError(nameProblem);
      return;
    }
    if (!isValidPatExpiresInDays(expiresInDays)) {
      setExpiresError(
        t("agentPat:errors.expiresInDaysInvalid", {
          min: PAT_EXPIRES_DAYS_MIN,
          max: PAT_EXPIRES_DAYS_MAX,
        }),
      );
      return;
    }
    if (currentPassword.length === 0) {
      setPasswordError(t("agentPat:errors.currentPasswordRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await aiAgentApi.issueMyAgentPat(agent.id, {
        name: normalizeAgentPatName(name),
        expiresInDays,
        currentPassword,
      });
      // The step-up password is spent; only the one-time secret moves on.
      setCurrentPassword("");
      setPasswordVisible(false);
      applyIssuedAgentPatToCache(queryClient, agent.id, created);
      setRawToken(created.rawToken);
    } catch (err: unknown) {
      const mapped = mapAgentPatError(err, t);
      if (mapped.field === "name") {
        setNameError(mapped.message);
      } else if (mapped.field === "expiresInDays") {
        setExpiresError(mapped.message);
      } else if (mapped.field === "currentPassword") {
        setPasswordError(mapped.message);
      } else {
        setFormAlert(mapped.message);
      }
      if (
        err instanceof ApiRequestError &&
        err.code === AGENT_PAT_ERROR_CODES.PAT_ACTIVE_LIMIT_REACHED
      ) {
        // The active-key cap changed elsewhere: refresh panel and counts.
        void queryClient.invalidateQueries({
          queryKey: aiAgentKeys.agentPats(agent.id),
        });
        void queryClient.invalidateQueries({
          queryKey: aiAgentKeys.personal(),
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const isConnectStep = rawToken !== null;
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "";

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={
        isConnectStep
          ? t("agentPat:modal.step2Title")
          : t("agentPat:modal.createTitle")
      }
      size="md"
      centered
      closeOnClickOutside={false}
      closeOnEscape={!isSubmitting && !isConnectStep}
      closeButtonProps={{
        disabled: isSubmitting,
        "aria-label": t("common:actions.close"),
      }}
    >
      {isConnectStep ? (
        <Stack gap="sm" className={classes.stepContent}>
          <Alert color="yellow" variant="light">
            {t("agentPat:modal.oneTimeWarning")}
          </Alert>
          <Button
            size="lg"
            fullWidth
            onClick={() =>
              mcpClipboard.copy(
                buildOpenPlanyMcpConfigSnippet(origin, rawToken ?? ""),
              )
            }
          >
            {t("agentPat:modal.copyMcpButton")}
          </Button>
          {mcpClipboard.copied && (
            <Text ta="center" size="sm" c="teal">
              {t("agentPat:modal.copyMcpDone")}
            </Text>
          )}
          <Button
            variant="subtle"
            size="compact-sm"
            aria-expanded={rawVisible}
            onClick={() => setRawVisible((prev) => !prev)}
          >
            {t("agentPat:modal.rawToggle")}
          </Button>
          {rawVisible && (
            <Stack gap="xs" className={classes.rawBox}>
              <Text size="xs" className={classes.rawToken}>
                {rawToken}
              </Text>
              <Button
                variant="default"
                size="xs"
                onClick={() => rawClipboard.copy(rawToken ?? "")}
              >
                {t("agentPat:modal.copyRawButton")}
              </Button>
              {rawClipboard.copied && (
                <Text size="xs" c="teal">
                  {t("agentPat:modal.copyRawDone")}
                </Text>
              )}
            </Stack>
          )}
          <Group justify="flex-end" mt="xs">
            <Button onClick={handleClose}>{t("agentPat:modal.done")}</Button>
          </Group>
        </Stack>
      ) : (
        <form onSubmit={(event) => void handleSubmit(event)} noValidate>
          <Stack gap="sm" className={classes.stepContent}>
            {formAlert && (
              <Alert color="red" role="alert">
                {formAlert}
              </Alert>
            )}

            <TextInput
              label={t("agentPat:modal.nameLabel")}
              placeholder={t("agentPat:modal.namePlaceholder")}
              value={name}
              onChange={(event) => {
                setName(event.currentTarget.value);
                if (nameError) setNameError(null);
                if (formAlert) setFormAlert(null);
              }}
              error={nameError}
              disabled={isSubmitting}
            />

            <NativeSelect
              label={t("agentPat:modal.expirationLabel")}
              value={String(expiresInDays)}
              data={PAT_EXPIRES_PRESETS.map((days) => ({
                value: String(days),
                label: expirationOptionLabel(t, days),
              }))}
              onChange={(event) => {
                const next = Number(event.currentTarget.value);
                if (isValidPatExpiresInDays(next)) {
                  setExpiresInDays(next);
                }
                if (expiresError) setExpiresError(null);
              }}
              error={expiresError}
              disabled={isSubmitting}
            />

            <Stack gap={4} mt="xs">
              <Text fw={600} size="sm">
                {t("agentPat:modal.reauthTitle")}
              </Text>
              <Text size="xs" c="dimmed">
                {t("agentPat:modal.reauthDescription")}
              </Text>
            </Stack>

            <PasswordInput
              label={t("agentPat:modal.currentPasswordLabel")}
              autoComplete="current-password"
              visible={passwordVisible}
              onVisibilityChange={setPasswordVisible}
              visibilityToggleButtonProps={{
                "aria-label": t(
                  passwordVisible
                    ? "agentPat:modal.hidePassword"
                    : "agentPat:modal.showPassword",
                ),
              }}
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.currentTarget.value);
                if (passwordError) setPasswordError(null);
                if (formAlert) setFormAlert(null);
              }}
              error={passwordError}
              disabled={isSubmitting}
            />

            <Group justify="flex-end" mt="xs">
              <Button
                type="button"
                variant="default"
                onClick={handleClose}
                disabled={isSubmitting}
              >
                {t("agentPat:modal.cancel")}
              </Button>
              <Button type="submit" loading={isSubmitting}>
                {t("agentPat:modal.submitCreate")}
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}
