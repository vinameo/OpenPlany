import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  MAX_AI_AGENTS_PER_OWNER,
  type MyAiAgentResponse,
} from "@repo/contracts";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import { AppHeader } from "../layout/AppHeader";
import { useAuth } from "../auth/useAuth";
import { HOME_PATH } from "../auth/sessionDestination";
import { ProfileModal } from "../profile/ProfileModal";
import { ChangeMyPasswordModal } from "../profile/password/ChangeMyPasswordModal";
import { SettingsLayoutFrame } from "../settings/SettingsLayoutFrame";
import { SettingsSectionFrame } from "../settings/SettingsSectionFrame";
import { WorkspaceFrame } from "../workspaces/shell/WorkspaceFrame";
import { workspacePath } from "../workspaces/workspacePaths";
import { BotIcon, PlusIcon } from "../workspaces/icons";
import { useWorkspaces } from "../workspaces/useWorkspaces";
import { AccountMobileNav, AccountSidebar } from "./AccountSidebar";
import { AiAgentActivityBadge, AiAgentLoopPill } from "./AiAgentActivityBadge";
import { AgentDetailView } from "./AgentDetailView";
import { CreateAiAgentModal } from "./CreateAiAgentModal";
import { useMyAiAgentsQuery } from "./api/aiAgentQueries";
import { aiAgentDetailPath, AI_AGENTS_PATH } from "./aiAgentPaths";
import classes from "./PersonalAiAgentsPage.module.css";

interface OwnedAgentCardProps {
  agent: MyAiAgentResponse;
  onOpen: () => void;
}

function OwnedAgentCard({ agent, onOpen }: OwnedAgentCardProps) {
  const { t } = useTranslation();

  return (
    <Paper withBorder p="md" radius="md" className={classes.agentCard}>
      <UnstyledButton onClick={onOpen} className={classes.agentCardButton}>
        <Group
          justify="space-between"
          align="flex-start"
          wrap="nowrap"
          gap="sm"
        >
          <Group gap="md" align="flex-start" wrap="nowrap">
            <div className={classes.agentIconBoxCompact}>
              <BotIcon width={18} height={18} />
            </div>
            <Stack gap={2} className={classes.identityText}>
              <Text fw={600}>{agent.displayName}</Text>
              <Text size="sm" className={classes.handleCode}>
                {`@${agent.handle}`}
              </Text>
              <Group gap="xs" wrap="wrap">
                <AiAgentActivityBadge lastSeenAt={agent.lastSeenAt} />
                {agent.loopAlert !== null && <AiAgentLoopPill kind="check" />}
              </Group>
            </Stack>
          </Group>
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
        <Text size="xs" c="dimmed" mt="sm">
          {t("aiAgent:personal.enabledProjects", {
            count: agent.enabledProjectCount,
          })}
          {" · "}
          {t("agentPat:card.keyCount", { count: agent.activeTokenCount })}
        </Text>
      </UnstyledButton>
    </Paper>
  );
}

export function PersonalAiAgentsPage() {
  const { t } = useTranslation();
  useDocumentTitle(t("aiAgent:personal.documentTitle"));

  const navigate = useNavigate();
  const { agentId } = useParams<{ agentId?: string }>();
  const { state: authState } = useAuth();
  const { state: wsState } = useWorkspaces();
  const isAuthenticated = authState.status === "authenticated";
  const user = isAuthenticated ? authState.session.user : null;

  const [createOpen, setCreateOpen] = useState(false);
  const [profileOpenings, setProfileOpenings] = useState(0);
  const [profileOpened, setProfileOpened] = useState(false);
  const [passwordOpenings, setPasswordOpenings] = useState(0);
  const [passwordOpened, setPasswordOpened] = useState(false);

  const activeWorkspace = useMemo(() => {
    if (wsState.status !== "ready" || wsState.workspaces.length === 0) {
      return undefined;
    }
    const last = wsState.lastWorkspaceSlug
      ? wsState.workspaces.find((w) => w.slug === wsState.lastWorkspaceSlug)
      : undefined;
    return last ?? wsState.workspaces[0];
  }, [wsState]);

  const backPath = activeWorkspace
    ? workspacePath(activeWorkspace.slug)
    : HOME_PATH;

  const agentsQuery = useMyAiAgentsQuery(isAuthenticated);
  const items = agentsQuery.data?.items ?? [];
  const maxQuota = agentsQuery.data?.maxQuota ?? MAX_AI_AGENTS_PER_OWNER;
  const activeCount = items.filter((agent) => agent.isActive).length;
  const quotaReached = items.length >= maxQuota;
  const activeKeyCount = items.reduce(
    (sum, agent) => sum + agent.activeTokenCount,
    0,
  );
  const attentionCount = items.filter(
    (agent) => agent.loopAlert !== null,
  ).length;

  const selectedAgent = agentId
    ? (items.find((agent) => agent.id === agentId) ?? null)
    : null;

  function openProfile(): void {
    setProfileOpenings((count) => count + 1);
    setProfileOpened(true);
  }

  function openPassword(): void {
    setPasswordOpenings((count) => count + 1);
    setPasswordOpened(true);
  }

  const sidebar = (
    <AccountSidebar
      user={user}
      backPath={backPath}
      agentCount={agentsQuery.data ? items.length : undefined}
      isInstanceAdmin={user?.isInstanceAdmin ?? false}
      onEditProfile={openProfile}
      onChangePassword={openPassword}
    />
  );

  const mobileNav = (
    <AccountMobileNav
      user={user}
      backPath={backPath}
      agentCount={agentsQuery.data ? items.length : undefined}
      isInstanceAdmin={user?.isInstanceAdmin ?? false}
      onEditProfile={openProfile}
      onChangePassword={openPassword}
    />
  );

  function renderList() {
    return (
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <div className={classes.titleText}>
            <Group gap="sm" align="center" wrap="wrap">
              <Title order={1} className={classes.pageTitle}>
                {t("aiAgent:personal.yourTitle")}
              </Title>
              <Badge variant="light" color="gray" size="sm">
                <span className={classes.tabularNums}>
                  {t("aiAgent:personal.quotaBadge", {
                    count: items.length,
                    max: maxQuota,
                  })}
                </span>
              </Badge>
            </Group>
            <Text size="sm" c="dimmed" mt={4}>
              {t("aiAgent:personal.subtitle")}
            </Text>
          </div>
          <Button
            leftSection={<PlusIcon width={16} height={16} />}
            disabled={!isAuthenticated || agentsQuery.isLoading || quotaReached}
            onClick={() => setCreateOpen(true)}
          >
            {t("aiAgent:personal.addButton")}
          </Button>
        </Group>

        <div className={classes.overviewStrip}>
          <Paper withBorder p="md" radius="md">
            <Text size="xs" c="dimmed">
              {t("aiAgent:overview.activeAgents")}
            </Text>
            <Text fw={600} mt={4} className={classes.tabularNums}>
              {t("aiAgent:overview.activeValue", {
                active: activeCount,
                total: items.length,
                max: maxQuota,
              })}
            </Text>
          </Paper>
          <Paper
            withBorder
            p="md"
            radius="md"
            data-slot="overview-connection-keys"
          >
            <Text size="xs" c="dimmed">
              {t("aiAgent:overview.connectionKeys")}
            </Text>
            <Text fw={600} mt={4} className={classes.tabularNums}>
              {t("agentPat:overview.activeKeys", { count: activeKeyCount })}
            </Text>
          </Paper>
          <Paper
            withBorder
            p="md"
            radius="md"
            data-slot="overview-operational-status"
          >
            <Text size="xs" c="dimmed">
              {t("aiAgent:overview.operationalStatus")}
            </Text>
            {agentsQuery.data ? (
              <Tooltip
                label={t("agentPat:loopAlert.operationalAttentionTooltip")}
                withArrow
              >
                <Text fw={600} mt={4} className={classes.tabularNums}>
                  {t("aiAgent:overview.operationalAttention", {
                    count: attentionCount,
                  })}
                </Text>
              </Tooltip>
            ) : (
              <Text size="sm" c="dimmed" mt={4}>
                {t("aiAgent:overview.operationalStatusPlaceholder")}
              </Text>
            )}
          </Paper>
        </div>

        {agentsQuery.isLoading ? (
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
          <Paper withBorder p="xl" radius="md" className={classes.emptyCard}>
            <Stack gap="sm" align="center">
              <div className={classes.emptyIconBox}>
                <BotIcon width={24} height={24} />
              </div>
              <Text fw={600}>{t("aiAgent:personal.emptyTitle")}</Text>
              <Text size="sm" c="dimmed" ta="center">
                {t("aiAgent:personal.emptyDescription")}
              </Text>
              <Button
                leftSection={<PlusIcon width={16} height={16} />}
                onClick={() => setCreateOpen(true)}
              >
                {t("aiAgent:personal.createButton")}
              </Button>
            </Stack>
          </Paper>
        ) : (
          <div className={classes.agentGrid}>
            {items.map((agent) => (
              <OwnedAgentCard
                key={agent.id}
                agent={agent}
                onOpen={() => navigate(aiAgentDetailPath(agent.id))}
              />
            ))}
            {!quotaReached && (
              <UnstyledButton
                className={classes.quickAddCard}
                onClick={() => setCreateOpen(true)}
              >
                <Group justify="center" gap="xs" wrap="nowrap">
                  <PlusIcon width={18} height={18} />
                  <Text fw={500} size="sm">
                    {t("aiAgent:personal.quickAddCard")}
                  </Text>
                </Group>
              </UnstyledButton>
            )}
          </div>
        )}
      </Stack>
    );
  }

  function renderDetail() {
    if (agentsQuery.isLoading) {
      return (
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
      );
    }
    if (agentsQuery.isError) {
      return (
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
      );
    }
    if (!selectedAgent) {
      return (
        <Stack gap="md" align="flex-start">
          <Alert color="red" role="alert">
            {t("aiAgent:errors.notFound")}
          </Alert>
          <Button
            component={Link}
            to={AI_AGENTS_PATH}
            variant="default"
            leftSection={<BotIcon width={16} height={16} />}
          >
            {t("aiAgent:personal.backToList")}
          </Button>
        </Stack>
      );
    }
    return <AgentDetailView agent={selectedAgent} />;
  }

  return (
    <>
      <AppHeader currentWorkspace={activeWorkspace} variant="workspace" />
      <WorkspaceFrame>
        <SettingsLayoutFrame sidebar={sidebar} mobileNav={mobileNav}>
          <SettingsSectionFrame
            icon={BotIcon}
            label={t("aiAgent:personal.title")}
            allowed
          >
            <div className={classes.canvas}>
              {agentId ? renderDetail() : renderList()}
            </div>
          </SettingsSectionFrame>
        </SettingsLayoutFrame>
      </WorkspaceFrame>

      {createOpen && user && (
        <CreateAiAgentModal
          opened={createOpen}
          userEmail={user.email}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {user && profileOpenings > 0 && (
        <ProfileModal
          key={profileOpenings}
          opened={profileOpened}
          onClose={() => setProfileOpened(false)}
          user={user}
        />
      )}

      {user && passwordOpenings > 0 && (
        <ChangeMyPasswordModal
          key={passwordOpenings}
          opened={passwordOpened}
          onClose={() => setPasswordOpened(false)}
          user={user}
        />
      )}
    </>
  );
}
