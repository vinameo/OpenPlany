import {
  ActionIcon,
  Avatar,
  Badge,
  Box,
  NavLink,
  ScrollArea,
  Select,
  Text,
} from "@mantine/core";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { AuthUser } from "../auth/api/authTypes";
import { KeyIcon, UserIcon } from "../profile/icons";
import { BotIcon } from "../workspaces/icons";
import { ArrowLeftIcon } from "../workspaces/icons";
import { SidebarNavItem } from "../workspaces/shell/SidebarNavItem";
import sidebarClasses from "../workspaces/shell/sidebarContent.module.css";
import { ADMIN_AI_AGENTS_PATH, AI_AGENTS_PATH } from "./aiAgentPaths";
import classes from "../settings/SettingsSidebar.module.css";

export interface AccountSidebarProps {
  user: AuthUser | null;
  backPath: string;
  agentCount?: number;
  isInstanceAdmin: boolean;
  onEditProfile: () => void;
  onChangePassword: () => void;
}

function AccountSummaryCard({ user }: { user: AuthUser }) {
  return (
    <div className={classes.workspaceCard}>
      <Avatar src={user.avatarUrl} alt="" radius="xl" size={30}>
        {user.displayName.trim().charAt(0).toUpperCase() || "?"}
      </Avatar>
      <div className={classes.workspaceInfo}>
        <Text className={classes.workspaceName} title={user.displayName}>
          {user.displayName}
        </Text>
        <Text className={classes.workspaceRole} title={user.email}>
          {user.email}
        </Text>
      </div>
    </div>
  );
}

interface AccountNavItemsProps {
  agentCount?: number;
  isInstanceAdmin: boolean;
  onEditProfile: () => void;
  onChangePassword: () => void;
}

function AccountNavItems({
  agentCount,
  isInstanceAdmin,
  onEditProfile,
  onChangePassword,
}: AccountNavItemsProps) {
  const { t } = useTranslation();

  return (
    <div className={classes.groupsWrapper}>
      <div className={classes.group}>
        <ul role="list" className={classes.sectionList}>
          <li>
            <NavLink
              component="button"
              type="button"
              label={t("profile:userMenu.editProfile")}
              leftSection={<UserIcon width={16} height={16} />}
              color="gray"
              variant="light"
              className={sidebarClasses.navItem}
              onClick={onEditProfile}
            />
          </li>
          <li>
            <NavLink
              component="button"
              type="button"
              label={t("profile:userMenu.changePassword")}
              leftSection={<KeyIcon width={16} height={16} />}
              color="gray"
              variant="light"
              className={sidebarClasses.navItem}
              onClick={onChangePassword}
            />
          </li>
          <li>
            <NavLink
              component={Link}
              to={AI_AGENTS_PATH}
              label={t("profile:userMenu.aiAgents")}
              leftSection={<BotIcon width={16} height={16} />}
              active
              color="gray"
              variant="light"
              aria-current="page"
              className={sidebarClasses.navItem}
              rightSection={
                agentCount !== undefined ? (
                  <Badge
                    size="xs"
                    variant="light"
                    color="gray"
                    aria-hidden="true"
                  >
                    {agentCount}
                  </Badge>
                ) : undefined
              }
            />
          </li>
        </ul>
        {isInstanceAdmin && (
          <div className={classes.groupWithMargin}>
            <Text
              component="h2"
              fz="sm"
              c="dimmed"
              className={classes.groupLabel}
            >
              {t("common:roles.workspace.admin")}
            </Text>
            <ul className={classes.sectionList}>
              <li>
                <SidebarNavItem
                  label={t("workspace:switcher.aiAgents")}
                  icon={<BotIcon width={16} height={16} />}
                  to={ADMIN_AI_AGENTS_PATH}
                />
              </li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export function AccountSidebar({
  user,
  backPath,
  agentCount,
  isInstanceAdmin,
  onEditProfile,
  onChangePassword,
}: AccountSidebarProps) {
  const { t } = useTranslation();

  return (
    <Box
      component="nav"
      aria-label={t("aiAgent:personal.title")}
      className={classes.nav}
      visibleFrom="sm"
    >
      <div className={classes.headerRow}>
        <ActionIcon
          component={Link}
          to={backPath}
          variant="subtle"
          color="gray"
          size="md"
          aria-label={t("aiAgent:personal.back")}
        >
          <ArrowLeftIcon width={18} height={18} />
        </ActionIcon>
        <Text className={classes.heading}>{t("aiAgent:personal.title")}</Text>
      </div>

      {user && <AccountSummaryCard user={user} />}

      <ScrollArea type="hover" scrollbarSize={6} className={classes.scrollArea}>
        <div className={classes.scrollContent}>
          <AccountNavItems
            agentCount={agentCount}
            isInstanceAdmin={isInstanceAdmin}
            onEditProfile={onEditProfile}
            onChangePassword={onChangePassword}
          />
        </div>
      </ScrollArea>
    </Box>
  );
}

export function AccountMobileNav({
  user,
  backPath,
  isInstanceAdmin,
  onEditProfile,
  onChangePassword,
}: AccountSidebarProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const selectData = [
    {
      value: "edit-profile",
      label: t("profile:userMenu.editProfile"),
    },
    {
      value: "change-password",
      label: t("profile:userMenu.changePassword"),
    },
    {
      value: "ai-agents",
      label: t("profile:userMenu.aiAgents"),
    },
    ...(isInstanceAdmin
      ? [
          {
            value: "admin-ai-agents",
            label: `${t("common:roles.workspace.admin")} · ${t("workspace:switcher.aiAgents")}`,
          },
        ]
      : []),
  ];

  return (
    <Box className={classes.mobileNav} hiddenFrom="sm">
      <div className={classes.mobileHeader}>
        <ActionIcon
          component={Link}
          to={backPath}
          variant="subtle"
          color="gray"
          size="md"
          aria-label={t("aiAgent:personal.back")}
        >
          <ArrowLeftIcon width={18} height={18} />
        </ActionIcon>
        <Text className={classes.heading}>{t("aiAgent:personal.title")}</Text>
      </div>

      <Select
        aria-label={t("profile:userMenu.ariaLabel", {
          name: user?.displayName ?? "",
        })}
        data={selectData}
        value="ai-agents"
        allowDeselect={false}
        searchable={false}
        checkIconPosition="right"
        onChange={(value) => {
          if (value === "edit-profile") {
            onEditProfile();
          } else if (value === "change-password") {
            onChangePassword();
          } else if (value === "ai-agents") {
            navigate(AI_AGENTS_PATH);
          } else if (value === "admin-ai-agents") {
            navigate(ADMIN_AI_AGENTS_PATH);
          }
        }}
      />
    </Box>
  );
}
