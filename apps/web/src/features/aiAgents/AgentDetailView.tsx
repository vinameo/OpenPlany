import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  normalizeAiAgentDisplayName,
  type MyAiAgentResponse,
} from "@repo/contracts";
import { ArrowLeftIcon, BotIcon } from "../workspaces/icons";
import { AiAgentActivityBadge } from "./AiAgentActivityBadge";
import { AiAgentLoopAlertBanner } from "./AiAgentLoopAlertBanner";
import { AgentConnectionKeysPanel } from "./AgentConnectionKeysPanel";
import { AgentProjectScopesPanel } from "./AgentProjectScopesPanel";
import {
  aiAgentDisplayNameError,
  mapAiAgentMutationError,
} from "./aiAgentErrors";
import {
  hideAiAgentUndoNotification,
  showAiAgentUndoNotification,
} from "./aiAgentNotifications";
import { AI_AGENTS_PATH } from "./aiAgentPaths";
import { useUpdateMyAiAgentMutation } from "./api/aiAgentQueries";
import classes from "./PersonalAiAgentsPage.module.css";

export interface AgentDetailViewProps {
  agent: MyAiAgentResponse;
}

export function AgentDetailView({ agent }: AgentDetailViewProps) {
  const { t } = useTranslation();
  const updateMutation = useUpdateMyAiAgentMutation();

  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(agent.displayName);
  const [nameError, setNameError] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);

  const latestAgentRef = useRef(agent);
  const statusToastAgentIdRef = useRef<string | null>(null);

  useEffect(() => {
    latestAgentRef.current = agent;
  }, [agent]);

  useEffect(() => {
    if (
      agent.deactivatedByAdmin &&
      statusToastAgentIdRef.current === agent.id
    ) {
      hideAiAgentUndoNotification();
      statusToastAgentIdRef.current = null;
    }
  }, [agent.deactivatedByAdmin, agent.id]);

  async function handleToggleActive() {
    const nextActive = !agent.isActive;
    setCardError(null);
    try {
      await updateMutation.mutateAsync({
        agentId: agent.id,
        body: { isActive: nextActive },
      });
      statusToastAgentIdRef.current = agent.id;
      showAiAgentUndoNotification({
        message: t(
          nextActive ? "aiAgent:toast.resumed" : "aiAgent:toast.paused",
          { handle: agent.handle },
        ),
        undoLabel: t("aiAgent:undo.action"),
        onUndo: async () => {
          const current = latestAgentRef.current;
          if (current.deactivatedByAdmin) {
            hideAiAgentUndoNotification();
            statusToastAgentIdRef.current = null;
            return;
          }
          try {
            await updateMutation.mutateAsync({
              agentId: agent.id,
              body: { isActive: agent.isActive },
            });
          } catch (err: unknown) {
            setCardError(mapAiAgentMutationError(err, t).message);
            hideAiAgentUndoNotification();
          } finally {
            statusToastAgentIdRef.current = null;
          }
        },
      });
    } catch (err: unknown) {
      setCardError(mapAiAgentMutationError(err, t).message);
    }
  }

  async function handleSaveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNameError(null);
    setCardError(null);

    const problem = aiAgentDisplayNameError(t, draftName);
    if (problem !== null) {
      setNameError(problem);
      return;
    }

    try {
      await updateMutation.mutateAsync({
        agentId: agent.id,
        body: { displayName: normalizeAiAgentDisplayName(draftName) },
      });
      setEditing(false);
    } catch (err: unknown) {
      const mapped = mapAiAgentMutationError(err, t);
      if (mapped.field === "displayName") {
        setNameError(mapped.message);
      } else {
        setCardError(mapped.message);
      }
    }
  }

  const isPending = updateMutation.isPending;
  const toggleLabel = agent.isActive
    ? t("aiAgent:personal.pauseButton")
    : t("aiAgent:personal.resumeButton");

  return (
    <Stack gap="lg">
      <div>
        <Button
          component={Link}
          to={AI_AGENTS_PATH}
          variant="subtle"
          size="compact-sm"
          leftSection={<ArrowLeftIcon width={16} height={16} />}
        >
          {t("aiAgent:personal.backToList")}
        </Button>
      </div>

      <Paper withBorder p="lg" radius="md">
        <Stack gap="md">
          {cardError && (
            <Alert color="red" role="alert">
              {cardError}
            </Alert>
          )}

          <Group
            justify="space-between"
            align="flex-start"
            wrap="wrap"
            gap="md"
          >
            <Group gap="md" align="flex-start" wrap="nowrap">
              <div className={classes.agentIconBox}>
                <BotIcon width={22} height={22} />
              </div>
              <Stack gap={4} className={classes.identityText}>
                <Group gap="xs" wrap="wrap">
                  <Title order={1} className={classes.identityName}>
                    {agent.displayName}
                  </Title>
                  {!agent.isActive && !agent.deactivatedByAdmin && (
                    <Badge size="xs" variant="light" color="gray">
                      {t("aiAgent:badge.inactive")}
                    </Badge>
                  )}
                  {agent.deactivatedByAdmin && (
                    <Badge size="xs" variant="light" color="red">
                      {t("aiAgent:badge.adminHold")}
                    </Badge>
                  )}
                </Group>
                <Text size="sm" className={classes.handleCode}>
                  {`@${agent.handle}`}
                </Text>
                <Group gap="xs" wrap="wrap" align="center">
                  <AiAgentActivityBadge lastSeenAt={agent.lastSeenAt} />
                  <Text size="xs" c="dimmed">
                    {t("aiAgent:personal.enabledProjects", {
                      count: agent.enabledProjectCount,
                    })}
                  </Text>
                </Group>
              </Stack>
            </Group>

            <Group gap="sm" wrap="wrap">
              <Button
                variant="default"
                disabled={isPending}
                aria-label={t("aiAgent:personal.editAriaLabel", {
                  name: agent.displayName,
                })}
                onClick={() => {
                  setDraftName(agent.displayName);
                  setNameError(null);
                  setEditing((prev) => !prev);
                }}
              >
                {t("aiAgent:personal.editButton")}
              </Button>
              <Button
                disabled={agent.deactivatedByAdmin || isPending}
                loading={isPending}
                onClick={() => void handleToggleActive()}
              >
                {toggleLabel}
              </Button>
            </Group>
          </Group>

          {editing && (
            <form onSubmit={(event) => void handleSaveName(event)} noValidate>
              <Group align="flex-start" wrap="wrap" gap="sm">
                <TextInput
                  className={classes.editNameInput}
                  label={t("aiAgent:personal.displayNameLabel")}
                  value={draftName}
                  onChange={(event) => {
                    setDraftName(event.currentTarget.value);
                    if (nameError) setNameError(null);
                  }}
                  error={nameError}
                  disabled={isPending}
                />
                <Group gap="xs" mt={22}>
                  <Button type="submit" size="sm" disabled={isPending}>
                    {t("aiAgent:personal.saveChanges")}
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    disabled={isPending}
                    onClick={() => setEditing(false)}
                  >
                    {t("common:actions.cancel")}
                  </Button>
                </Group>
              </Group>
            </form>
          )}
        </Stack>
      </Paper>

      {agent.loopAlert !== null && (
        <AiAgentLoopAlertBanner
          agentId={agent.id}
          loopAlert={agent.loopAlert}
        />
      )}

      <div className={classes.detailGrid}>
        <Paper withBorder p="lg" radius="md" data-slot="agent-connection-keys">
          <AgentConnectionKeysPanel agent={agent} />
        </Paper>

        <AgentProjectScopesPanel key={agent.id} agent={agent} />
      </div>
    </Stack>
  );
}
