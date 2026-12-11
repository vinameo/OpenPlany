import { Avatar, Badge, Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { AiAgentSponsorSummary } from "@repo/contracts";
import classes from "./PersonalAiAgentsPage.module.css";

export interface AiAgentIdentityCellProps {
  handle: string;
  displayName: string;
}

export function AiAgentIdentityCell({
  handle,
  displayName,
}: AiAgentIdentityCellProps) {
  const { t } = useTranslation();
  return (
    <Stack gap={2}>
      <Group gap="xs" wrap="wrap">
        <Text size="sm" className={classes.handleCode}>
          {`@${handle}`}
        </Text>
        <Badge size="xs" variant="light">
          {t("aiAgent:badge.bot")}
        </Badge>
      </Group>
      <Text size="xs" c="dimmed">
        {displayName}
      </Text>
    </Stack>
  );
}

export interface AiAgentSponsorCellProps {
  owner: AiAgentSponsorSummary;
}

export function AiAgentSponsorCell({ owner }: AiAgentSponsorCellProps) {
  const { t } = useTranslation();
  const initial = owner.displayName.trim().charAt(0).toUpperCase() || "?";

  return (
    <Group gap="xs" wrap="nowrap">
      <Avatar src={owner.avatarUrl} alt="" radius="xl" size="sm">
        {initial}
      </Avatar>
      <Stack gap={2}>
        <Group gap={6} wrap="wrap">
          <Text size="sm" fw={500}>
            {owner.displayName}
          </Text>
          {!owner.isActive && (
            <Badge size="xs" color="gray" variant="light">
              {t("aiAgent:badge.deactivatedOwner")}
            </Badge>
          )}
        </Group>
        {owner.email && (
          <Text size="xs" c="dimmed">
            {owner.email}
          </Text>
        )}
      </Stack>
    </Group>
  );
}
