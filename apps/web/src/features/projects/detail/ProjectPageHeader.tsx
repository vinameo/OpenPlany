import { useState } from "react";
import {
  ActionIcon,
  Anchor,
  Breadcrumbs,
  Button,
  Skeleton,
  Text,
} from "@mantine/core";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ManageProjectMyAiAgentsModal } from "../../aiAgents/ManageProjectMyAiAgentsModal";
import { useCurrentWorkspace } from "../../workspaces/currentWorkspace/useCurrentWorkspace";
import { useWorkspaceSidebar } from "../../workspaces/shell/useWorkspaceSidebar";
import { SidebarExpandButton } from "../../workspaces/shell/SidebarExpandButton";
import { BotIcon } from "../../workspaces/icons";
import { ProjectIcon } from "../ProjectIcon";
import { projectPath } from "../projectPaths";
import { useCurrentProject } from "./currentProjectContext";
import { useProjectPageMeta } from "./projectPageHandle";
import headerClasses from "../../workspaces/shell/pageHeader.module.css";
import classes from "./ProjectPageHeader.module.css";
import { workspacePath } from "../../workspaces/workspacePaths";

export function ProjectPageHeader() {
  const { t } = useTranslation();
  const { workspace } = useCurrentWorkspace();
  const { project } = useCurrentProject();
  const { mode } = useWorkspaceSidebar();
  const pageMeta = useProjectPageMeta();
  const pageTitle = pageMeta?.titleKey ? t(pageMeta.titleKey) : pageMeta?.title;
  const [manageOpen, setManageOpen] = useState(false);

  return (
    <>
      <header className={headerClasses.pageHeader}>
        <div className={headerClasses.titleGroup}>
          <SidebarExpandButton />
          <nav
            aria-label={t("project:detail.breadcrumb")}
            className={classes.breadcrumbNav}
          >
            <Breadcrumbs
              separator="›"
              separatorMargin={6}
              classNames={{ root: classes.breadcrumbs }}
            >
              {mode === "desktop" && (
                <Anchor
                  component={Link}
                  to={workspacePath(workspace.slug)}
                  className={classes.breadcrumbLink}
                  title={workspace.name}
                  underline="hover"
                  c="inherit"
                >
                  {workspace.name}
                </Anchor>
              )}

              {project ? (
                <Anchor
                  component={Link}
                  to={projectPath(workspace.slug, project.identifier)}
                  className={classes.breadcrumbLink}
                  title={project.name}
                  underline="hover"
                  c="inherit"
                >
                  <ProjectIcon icon={project.icon} size={16} />
                  <span className={classes.breadcrumbProjectName}>
                    {project.name}
                  </span>
                </Anchor>
              ) : (
                <Skeleton
                  height={14}
                  width={120}
                  aria-label={t("project:detail.loadingProject")}
                />
              )}

              <Text
                aria-current="page"
                className={classes.breadcrumbItem}
                title={pageTitle}
                fw={500}
              >
                {pageTitle}
              </Text>
            </Breadcrumbs>
          </nav>
        </div>
        <div className={classes.headerActions}>
          {project &&
            (mode === "mobile" ? (
              <ActionIcon
                variant="default"
                size="md"
                aria-label={t("aiAgent:manage.button")}
                title={t("aiAgent:manage.button")}
                onClick={() => setManageOpen(true)}
              >
                <BotIcon width={16} height={16} />
              </ActionIcon>
            ) : (
              <Button
                variant="default"
                size="md"
                leftSection={<BotIcon width={16} height={16} />}
                onClick={() => setManageOpen(true)}
              >
                {t("aiAgent:manage.button")}
              </Button>
            ))}
        </div>
      </header>

      {manageOpen && project && (
        <ManageProjectMyAiAgentsModal
          opened={manageOpen}
          onClose={() => setManageOpen(false)}
          project={project}
          workspaceSlug={workspace.slug}
        />
      )}
    </>
  );
}
