import { useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Paper,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  AI_AGENT_DISPLAY_NAME_MAX,
  isValidAiAgentDisplayName,
  MAX_AI_AGENTS_PER_OWNER,
  normalizeAiAgentDisplayName,
  suggestAiAgentHandlePrefix,
  validateAiAgentHandle,
  type MyAiAgentResponse,
} from "@repo/contracts";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import { AdminPageLayout } from "../admin/AdminPageLayout";
import { useAuth } from "../auth/useAuth";
import { AgentProjectScopesPanel } from "./AgentProjectScopesPanel";
import { mapAiAgentMutationError } from "./aiAgentErrors";
import {
  useCreateMyAiAgentMutation,
  useMyAiAgentsQuery,
  useUpdateMyAiAgentMutation,
} from "./api/aiAgentQueries";
import classes from "./PersonalAiAgentsPage.module.css";

interface CreateAiAgentFormCardProps {
  suggestedPrefix: string;
  onCreated: (agentId: string) => void;
}

function CreateAiAgentFormCard({
  suggestedPrefix,
  onCreated,
}: CreateAiAgentFormCardProps) {
  const { t } = useTranslation();
  const createMutation = useCreateMyAiAgentMutation();

  const [handle, setHandle] = useState(suggestedPrefix);
  const [displayName, setDisplayName] = useState("");
  const [handleError, setHandleError] = useState<string | null>(null);
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [formAlert, setFormAlert] = useState<string | null>(null);

  const exampleSuffix = "coder-1";
  const defaultPrefix = "name.";
  const exampleHandle = `${suggestedPrefix || defaultPrefix}${exampleSuffix}`;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setHandleError(null);
    setDisplayNameError(null);
    setFormAlert(null);

    let hasClientError = false;
    const trimmedHandle = handle.trim();
    const handleCheck = validateAiAgentHandle(trimmedHandle);
    if (trimmedHandle.length === 0) {
      setHandleError(t("aiAgent:errors.handleRequired"));
      hasClientError = true;
    } else if (!handleCheck.ok) {
      setHandleError(t("aiAgent:errors.handleInvalid"));
      hasClientError = true;
    }

    const normalizedName = normalizeAiAgentDisplayName(displayName);
    if (normalizedName.length === 0) {
      setDisplayNameError(t("aiAgent:errors.displayNameRequired"));
      hasClientError = true;
    } else if (normalizedName.length > AI_AGENT_DISPLAY_NAME_MAX) {
      setDisplayNameError(
        t("aiAgent:errors.displayNameTooLong", {
          max: AI_AGENT_DISPLAY_NAME_MAX,
        }),
      );
      hasClientError = true;
    } else if (!isValidAiAgentDisplayName(displayName)) {
      setDisplayNameError(t("aiAgent:errors.displayNameHiddenChars"));
      hasClientError = true;
    }

    if (hasClientError || !handleCheck.ok) {
      return;
    }

    try {
      const created = await createMutation.mutateAsync({
        handle: handleCheck.handle,
        displayName: normalizedName,
      });
      setHandle(suggestedPrefix);
      setDisplayName("");
      onCreated(created.id);
    } catch (err: unknown) {
      const mapped = mapAiAgentMutationError(err, t);
      if (mapped.field === "handle") {
        setHandleError(mapped.message);
      } else if (mapped.field === "displayName") {
        setDisplayNameError(mapped.message);
      } else {
        setFormAlert(mapped.message);
      }
    }
  }

  return (
    <Paper withBorder p="lg" radius="md">
      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <Stack gap="sm">
          <Title order={2} size="h4">
            {t("aiAgent:personal.createTitle")}
          </Title>

          {formAlert && (
            <Alert color="red" role="alert">
              {formAlert}
            </Alert>
          )}

          <Group align="flex-start" grow wrap="wrap">
            <TextInput
              label={t("aiAgent:personal.handleLabel")}
              description={t("aiAgent:personal.handleDescription", {
                example: exampleHandle,
              })}
              placeholder={t("aiAgent:personal.handlePlaceholder")}
              leftSection="@"
              value={handle}
              onChange={(event) => {
                setHandle(event.currentTarget.value);
                if (handleError) setHandleError(null);
              }}
              error={handleError}
              disabled={createMutation.isPending}
            />

            <TextInput
              label={t("aiAgent:personal.displayNameLabel")}
              placeholder={t("aiAgent:personal.displayNamePlaceholder")}
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.currentTarget.value);
                if (displayNameError) setDisplayNameError(null);
              }}
              error={displayNameError}
              disabled={createMutation.isPending}
            />
          </Group>

          <Group justify="flex-end">
            <Button type="submit" disabled={createMutation.isPending}>
              {t("aiAgent:personal.submitCreate")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Paper>
  );
}

interface OwnedAgentCardProps {
  agent: MyAiAgentResponse;
  selected: boolean;
  onSelect: () => void;
}

function OwnedAgentCard({ agent, selected, onSelect }: OwnedAgentCardProps) {
  const { t } = useTranslation();
  const updateMutation = useUpdateMyAiAgentMutation();

  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(agent.displayName);
  const [nameError, setNameError] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);

  async function handleToggleActive(nextActive: boolean) {
    setCardError(null);
    try {
      await updateMutation.mutateAsync({
        agentId: agent.id,
        body: { isActive: nextActive },
      });
    } catch (err: unknown) {
      setCardError(mapAiAgentMutationError(err, t).message);
    }
  }

  async function handleSaveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNameError(null);
    setCardError(null);

    const normalized = normalizeAiAgentDisplayName(draftName);
    if (normalized.length === 0) {
      setNameError(t("aiAgent:errors.displayNameRequired"));
      return;
    }
    if (normalized.length > AI_AGENT_DISPLAY_NAME_MAX) {
      setNameError(
        t("aiAgent:errors.displayNameTooLong", {
          max: AI_AGENT_DISPLAY_NAME_MAX,
        }),
      );
      return;
    }
    if (!isValidAiAgentDisplayName(draftName)) {
      setNameError(t("aiAgent:errors.displayNameHiddenChars"));
      return;
    }

    try {
      await updateMutation.mutateAsync({
        agentId: agent.id,
        body: { displayName: normalized },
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

  return (
    <Paper
      withBorder
      p="md"
      radius="md"
      className={`${classes.agentCard} ${selected ? classes.agentCardSelected : ""}`}
    >
      <Stack gap="xs">
        {cardError && (
          <Alert color="red" role="alert">
            {cardError}
          </Alert>
        )}

        <Group justify="space-between" align="center" wrap="wrap">
          <UnstyledButton
            onClick={onSelect}
            aria-pressed={selected}
            className={classes.agentSelectButton}
          >
            <Group gap="xs" wrap="wrap">
              <Text size="sm" className={classes.handleCode}>
                {`@${agent.handle}`}
              </Text>
              <Badge size="xs" variant="light">
                {t("aiAgent:badge.bot")}
              </Badge>
              <Badge
                size="xs"
                variant="light"
                color={agent.isActive ? "teal" : "gray"}
              >
                {agent.isActive
                  ? t("aiAgent:badge.active")
                  : t("aiAgent:badge.inactive")}
              </Badge>
              {agent.deactivatedByAdmin && (
                <Badge size="xs" variant="light" color="red">
                  {t("aiAgent:badge.adminHold")}
                </Badge>
              )}
            </Group>
            <Group gap="sm" mt={4} wrap="wrap">
              <Text size="sm" fw={500}>
                {agent.displayName}
              </Text>
              <Text size="xs" c="dimmed">
                {t("aiAgent:personal.enabledProjects", {
                  count: agent.enabledProjectCount,
                })}
              </Text>
            </Group>
          </UnstyledButton>

          <Group gap="sm" wrap="nowrap">
            <Button
              variant="subtle"
              size="xs"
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

            <Switch
              checked={agent.isActive}
              disabled={agent.deactivatedByAdmin || updateMutation.isPending}
              aria-label={t("aiAgent:personal.activeSwitchLabel", {
                handle: agent.handle,
              })}
              onChange={(event) => {
                void handleToggleActive(event.currentTarget.checked);
              }}
            />
          </Group>
        </Group>

        {editing && (
          <form onSubmit={(event) => void handleSaveName(event)} noValidate>
            <Group align="flex-start" mt="xs" wrap="wrap">
              <TextInput
                size="xs"
                className={classes.editNameInput}
                label={t("aiAgent:personal.displayNameLabel")}
                value={draftName}
                onChange={(event) => {
                  setDraftName(event.currentTarget.value);
                  if (nameError) setNameError(null);
                }}
                error={nameError}
                disabled={updateMutation.isPending}
              />
              <Group gap="xs" mt={22}>
                <Button
                  type="submit"
                  size="xs"
                  disabled={updateMutation.isPending}
                >
                  {t("aiAgent:personal.saveChanges")}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  disabled={updateMutation.isPending}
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
  );
}

export function PersonalAiAgentsPage() {
  const { t } = useTranslation();
  useDocumentTitle(t("aiAgent:personal.documentTitle"));

  const { state: authState } = useAuth();
  const isAuthenticated = authState.status === "authenticated";
  const suggestedPrefix = isAuthenticated
    ? suggestAiAgentHandlePrefix(authState.session.user.email)
    : "";

  const agentsQuery = useMyAiAgentsQuery(isAuthenticated);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);

  const items = agentsQuery.data?.items ?? [];
  const maxQuota = agentsQuery.data?.maxQuota ?? MAX_AI_AGENTS_PER_OWNER;
  const selectedAgent =
    items.find((agent) => agent.id === selectedAgentId) ?? items[0] ?? null;

  const quotaBadge = agentsQuery.data ? (
    <Badge variant="light" color="gray" size="sm">
      {t("aiAgent:personal.quota", { count: items.length, max: maxQuota })}
    </Badge>
  ) : undefined;

  return (
    <AdminPageLayout
      title={t("aiAgent:personal.title")}
      subtitle={t("aiAgent:personal.subtitle")}
      badge={quotaBadge}
      backLabel={t("aiAgent:personal.back")}
      maxWidth={960}
    >
      <div className={classes.layoutStack}>
        {isAuthenticated && (
          <CreateAiAgentFormCard
            key={suggestedPrefix}
            suggestedPrefix={suggestedPrefix}
            onCreated={(agentId) => setSelectedAgentId(agentId)}
          />
        )}

        {authState.status === "loading" || agentsQuery.isLoading ? (
          <Paper
            withBorder
            p="lg"
            radius="md"
            role="status"
            aria-label={t("aiAgent:personal.loading")}
          >
            <Group gap="sm">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                {t("aiAgent:personal.loading")}
              </Text>
            </Group>
          </Paper>
        ) : agentsQuery.isError ? (
          <Alert color="red" role="alert">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{t("aiAgent:personal.loadError")}</Text>
              <Button
                variant="default"
                size="xs"
                onClick={() => void agentsQuery.refetch()}
              >
                {t("common:actions.tryAgain")}
              </Button>
            </Stack>
          </Alert>
        ) : items.length === 0 ? (
          <Paper withBorder p="xl" radius="md">
            <Stack gap={4} align="center">
              <Text fw={600}>{t("aiAgent:personal.emptyTitle")}</Text>
              <Text size="sm" c="dimmed" ta="center">
                {t("aiAgent:personal.emptyDescription")}
              </Text>
            </Stack>
          </Paper>
        ) : (
          <Stack gap="sm">
            {items.map((agent) => (
              <OwnedAgentCard
                key={agent.id}
                agent={agent}
                selected={selectedAgent?.id === agent.id}
                onSelect={() => setSelectedAgentId(agent.id)}
              />
            ))}
          </Stack>
        )}

        {selectedAgent && (
          <AgentProjectScopesPanel
            key={selectedAgent.id}
            agent={selectedAgent}
          />
        )}
      </div>
    </AdminPageLayout>
  );
}
