import { useState } from "react";
import {
  Alert,
  Button,
  Group,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { PAT_LOOP_COOLDOWN_SECONDS, type PatLoopAlert } from "@repo/contracts";
import { languageLocale } from "../../i18n";
import { ChevronDownIcon } from "../workspaces/icons";
import { AgentPatRevokeDialog } from "./AgentPatRevokeDialog";
import { mapAgentPatError } from "./agentPatErrors";
import { useRevokeMyAgentPatMutation } from "./api/aiAgentQueries";
import classes from "./AiAgentHeartbeat.module.css";

export interface AiAgentLoopAlertBannerProps {
  agentId: string;
  loopAlert: PatLoopAlert;
}

/**
 * Plain-language loop-breaker alert (design §4.2): explains the `60s` cooldown
 * without exposing REST paths, error codes or key prefixes upfront. Raw
 * `tokenPrefix`, `errorCode`, `route` and `trippedAt` live behind the
 * collapsible *Technical details* disclosure, and *Revoke failing key* opens
 * the passwordless revoke confirmation for `loopAlert.patId`.
 */
export function AiAgentLoopAlertBanner({
  agentId,
  loopAlert,
}: AiAgentLoopAlertBannerProps) {
  const { t } = useTranslation();
  const revokeMutation = useRevokeMyAgentPatMutation();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const trippedFormatter = new Intl.DateTimeFormat(languageLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  async function handleConfirmRevoke() {
    setBannerError(null);
    try {
      await revokeMutation.mutateAsync({
        agentId,
        tokenId: loopAlert.patId,
      });
      notifications.show({
        message: t("agentPat:revoke.successToast", {
          name: loopAlert.tokenPrefix,
        }),
      });
      setConfirmOpen(false);
    } catch (err: unknown) {
      setConfirmOpen(false);
      setBannerError(mapAgentPatError(err, t).message);
    }
  }

  return (
    <Alert
      color="red"
      variant="light"
      role="alert"
      className={classes.loopBanner}
    >
      <div className={classes.loopBannerBody}>
        <Title order={3} size="h5">
          {t("agentPat:loopAlert.title")}
        </Title>
        <Text size="sm">
          {t("agentPat:loopAlert.description", {
            seconds: PAT_LOOP_COOLDOWN_SECONDS,
          })}
        </Text>

        {bannerError && (
          <Text size="sm" c="red" role="alert">
            {bannerError}
          </Text>
        )}

        <Group gap="sm" className={classes.bannerActions}>
          <Button
            color="red"
            size="sm"
            disabled={revokeMutation.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            {t("agentPat:loopAlert.revokeFailingKey")}
          </Button>
          <UnstyledButton
            component="button"
            type="button"
            className={classes.detailsToggle}
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((prev) => !prev)}
          >
            {t("agentPat:loopAlert.technicalDetails")}
            <ChevronDownIcon
              width={14}
              height={14}
              className={`${classes.detailsToggleIcon} ${
                detailsOpen ? classes.detailsToggleOpen : ""
              }`}
            />
          </UnstyledButton>
        </Group>

        {detailsOpen && (
          <dl className={classes.detailsList} data-slot="loop-alert-details">
            <div className={classes.detailsRow}>
              <dt className={classes.detailsTerm}>
                {t("agentPat:loopAlert.tokenPrefixLabel")}
              </dt>
              <dd className={classes.detailsValue}>{loopAlert.tokenPrefix}</dd>
            </div>
            <div className={classes.detailsRow}>
              <dt className={classes.detailsTerm}>
                {t("agentPat:loopAlert.errorCodeLabel")}
              </dt>
              <dd className={classes.detailsValue}>{loopAlert.errorCode}</dd>
            </div>
            <div className={classes.detailsRow}>
              <dt className={classes.detailsTerm}>
                {t("agentPat:loopAlert.routeLabel")}
              </dt>
              <dd className={classes.detailsValue}>{loopAlert.route}</dd>
            </div>
            <div className={classes.detailsRow}>
              <dt className={classes.detailsTerm}>
                {t("agentPat:loopAlert.trippedAtLabel")}
              </dt>
              <dd className={classes.detailsValue}>
                {trippedFormatter.format(new Date(loopAlert.trippedAt))}
              </dd>
            </div>
          </dl>
        )}
      </div>

      <AgentPatRevokeDialog
        opened={confirmOpen}
        title={t("agentPat:revoke.title", { name: loopAlert.tokenPrefix })}
        body={t("agentPat:revoke.body", { prefix: loopAlert.tokenPrefix })}
        keepLabel={t("agentPat:revoke.keep")}
        confirmLabel={t("agentPat:revoke.confirm")}
        pending={revokeMutation.isPending}
        onKeep={() => setConfirmOpen(false)}
        onConfirm={() => void handleConfirmRevoke()}
      />
    </Alert>
  );
}
