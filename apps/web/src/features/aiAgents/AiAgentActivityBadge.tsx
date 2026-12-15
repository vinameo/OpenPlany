import { useState } from "react";
import { Badge, Group, Text, Tooltip } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { PAT_ACTIVE_RECENT_SECONDS } from "@repo/contracts";
import { languageLocale } from "../../i18n";
import classes from "./AiAgentHeartbeat.module.css";

/**
 * Relative "time ago" label for an agent's last activity. `Intl.RelativeTimeFormat`
 * keeps the output localized (`20m ago` / `20 phút trước`) without hardcoded copy.
 */
function formatRelativeActivity(
  lastSeenAt: string,
  now: number = Date.now(),
): string {
  const seenMs = Date.parse(lastSeenAt);
  const elapsedSeconds = Number.isFinite(seenMs)
    ? Math.max(0, Math.floor((now - seenMs) / 1000))
    : 0;
  const formatter = new Intl.RelativeTimeFormat(languageLocale(), {
    numeric: "always",
    style: "narrow",
  });
  if (elapsedSeconds < 60) {
    return formatter.format(-Math.max(1, elapsedSeconds), "second");
  }
  const minutes = Math.floor(elapsedSeconds / 60);
  if (minutes < 60) return formatter.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return formatter.format(-hours, "hour");
  return formatter.format(-Math.floor(hours / 24), "day");
}

export interface AiAgentActivityBadgeProps {
  lastSeenAt: string | null;
}

/**
 * Calm live heartbeat indicator (design §4/§6): a green dot + *Connected* while
 * the agent was seen within `PAT_ACTIVE_RECENT_SECONDS`, a relative activity
 * timestamp otherwise, and *Never connected* when it has never called.
 */
export function AiAgentActivityBadge({
  lastSeenAt,
}: AiAgentActivityBadgeProps) {
  const { t } = useTranslation();
  const [now] = useState(() => Date.now());

  if (lastSeenAt === null) {
    return (
      <Text size="xs" c="dimmed" className={classes.activityBadge}>
        {t("agentPat:activity.neverConnected")}
      </Text>
    );
  }

  const seenMs = Date.parse(lastSeenAt);
  const isRecent =
    Number.isFinite(seenMs) && now - seenMs < PAT_ACTIVE_RECENT_SECONDS * 1000;

  if (isRecent) {
    return (
      <Tooltip label={t("agentPat:activity.connectedTooltip")} withArrow>
        <Group
          gap={6}
          wrap="nowrap"
          className={classes.activityBadge}
          role="status"
        >
          <span className={classes.connectedDot} aria-hidden="true" />
          <Text size="xs" fw={600} className={classes.connectedText}>
            {t("agentPat:activity.connected")}
          </Text>
        </Group>
      </Tooltip>
    );
  }

  if (!Number.isFinite(seenMs)) {
    return (
      <Text size="xs" c="dimmed" className={classes.activityBadge}>
        {t("agentPat:activity.neverConnected")}
      </Text>
    );
  }

  return (
    <Text size="xs" c="dimmed" className={classes.activityBadge}>
      {t("agentPat:activity.lastSeen", {
        time: formatRelativeActivity(lastSeenAt, now),
      })}
    </Text>
  );
}

export interface AiAgentLoopPillProps {
  /** `"check"` shows *Loop check needed* on cards; `"row"` shows *Looping* on table rows. */
  kind?: "row" | "check";
}

/** Compact rose exception pill rendered only when `loopAlert !== null`. */
export function AiAgentLoopPill({ kind = "row" }: AiAgentLoopPillProps) {
  const { t } = useTranslation();
  return (
    <Badge
      size="xs"
      variant="light"
      color="red"
      radius="xl"
      className={classes.loopPill}
    >
      {kind === "check"
        ? t("agentPat:loopAlert.loopCheckNeeded")
        : t("agentPat:loopAlert.rowPill")}
    </Badge>
  );
}
