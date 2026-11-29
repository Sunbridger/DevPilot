import { useEffect, useMemo, useState } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import type { WorkerEvent } from "../lib/types.ts";
import { call, onOpenIssue, onWorkerEvent } from "../lib/bridge.ts";
import { navActions, useNav } from "./navigation.ts";
import type { Route } from "./navigation.ts";
import { useTheme } from "./theme.ts";
import { ShellContext } from "./shell-context.tsx";
import { TitleBar } from "../components/shell/title-bar.tsx";
import { Rail } from "../components/shell/rail.tsx";
import { NavPanel } from "../components/shell/nav-panel.tsx";
import { CommandPalette } from "../components/command/command-palette.tsx";
import { IssuesView } from "../features/issues/issues-view.tsx";
import { IssueDetailView } from "../features/issues/issue-detail-view.tsx";
import { ProjectsView } from "../features/projects/projects-view.tsx";
import { PostmortemsView } from "../features/postmortems/postmortems-view.tsx";
import { PostmortemDetailView } from "../features/postmortems/postmortem-detail-view.tsx";
import { SettingsView } from "../features/settings/settings-view.tsx";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 3_000,
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Shell />
    </QueryClientProvider>
  );
}

function Shell() {
  const nav = useNav();
  const showNavPanel = nav.route.kind === "settings";
  const [commandOpen, setCommandOpen] = useState(false);
  const [theme] = useTheme();
  const client = useQueryClient();

  useEffect(() => {
    const off = onWorkerEvent((raw) => {
      const event = raw as WorkerEvent;
      if (event.type === "task_event") {
        if (event.event.kind === "status" || event.event.kind === "error") {
          void client.invalidateQueries({ queryKey: ["task", event.taskId] });
        }
        return;
      }
      if (event.type === "task_changed") {
        void client.invalidateQueries({ queryKey: ["tasks"] });
        void client.invalidateQueries({ queryKey: ["stats"] });
        void client.invalidateQueries({ queryKey: ["issues"] });
        void client.invalidateQueries({ queryKey: ["issue", event.issueId] });
        void client.invalidateQueries({ queryKey: ["task", event.taskId] });
        void client.invalidateQueries({ queryKey: ["agent"] });
        return;
      }
      if (event.type === "task_notification") {
        void client.invalidateQueries({ queryKey: ["stats"] });
        if (document.hasFocus()) {
          const notification = event.notification;
          const options = {
            id: `notification:${notification.kind}:${notification.taskId}`,
            description: notification.issueTitle,
            ...(notification.issueId
              ? {
                  action: {
                    label: "打开",
                    onClick: () =>
                      navActions.navigate({
                        kind: "issue",
                        id: notification.issueId,
                      }),
                  },
                }
              : {}),
          };
          if (notification.kind === "plan_review") {
            toast.info("方案待审批", options);
          } else if (notification.kind === "completed") {
            toast.success("修复完成", options);
          } else if (notification.kind === "autofix_blocked") {
            toast.warning("自动修复未启动", options);
          } else {
            toast.error("修复失败", options);
          }
        }
        return;
      }
      if (event.type === "issues_synced") {
        void client.invalidateQueries({ queryKey: ["issues"] });
        void client.invalidateQueries({ queryKey: ["stats"] });
        void client.invalidateQueries({ queryKey: ["projects"] });
        void client.invalidateQueries({ queryKey: ["data-source"] });
        return;
      }
      if (event.type === "autofix_blocked") {
        void client.invalidateQueries({ queryKey: ["issues"] });
        void client.invalidateQueries({ queryKey: ["stats"] });
        void client.invalidateQueries({ queryKey: ["projects"] });
        return;
      }
      if (event.type === "memory_compacted") {
        void client.invalidateQueries({ queryKey: ["postmortems"] });
        void client.invalidateQueries({ queryKey: ["postmortem"] });
        return;
      }
      if (event.type === "postmortem_changed") {
        void client.invalidateQueries({ queryKey: ["postmortems"] });
        void client.invalidateQueries({ queryKey: ["postmortem"] });
        void client.invalidateQueries({
          queryKey: ["postmortem-task", event.taskId],
        });
        void client.invalidateQueries({ queryKey: ["issue", event.issueId] });
      }
    });
    return off;
  }, [client]);

  useEffect(() => {
    const off = onOpenIssue((issueId) => {
      navActions.navigate({ kind: "issue", id: issueId });
    });
    // 窗口被通知唤起时，事件可能早于 React 挂载；启动后再取一次待打开的问题。
    void call<string | null>("app.pendingIssue").then((issueId) => {
      if (issueId) navActions.navigate({ kind: "issue", id: issueId });
    });
    return off;
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setCommandOpen((value) => !value);
        return;
      }
      if (event.key === "[") {
        event.preventDefault();
        navActions.back();
        return;
      }
      if (event.key === "]") {
        event.preventDefault();
        navActions.forward();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shellActions = useMemo(
    () => ({
      openCommand: () => setCommandOpen(true),
    }),
    [],
  );

  return (
    <ShellContext.Provider value={shellActions}>
      <div className="flex h-full flex-col overflow-hidden bg-app">
        <TitleBar />
        <div className="flex min-h-0 flex-1">
          <Rail />
          {showNavPanel ? <NavPanel /> : null}
          <main
            className={
              showNavPanel
                ? "flex min-h-0 min-w-0 flex-1 p-1.5 pl-0"
                : "flex min-h-0 min-w-0 flex-1 p-1.5"
            }
          >
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-canvas shadow-[0_1px_2px_rgb(15_23_42_/_0.04)]">
              <RouteView route={nav.route} />
            </div>
          </main>
        </div>
      </div>

      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
      <Toaster
        theme={theme === "system" ? "system" : theme}
        position="bottom-right"
        richColors
        closeButton
        toastOptions={{ className: "font-sans text-label" }}
      />
    </ShellContext.Provider>
  );
}

function RouteView({ route }: { route: Route }) {
  switch (route.kind) {
    case "issues":
      return (
        <IssuesView
          filter={route.filter}
          onChange={(filter) => navActions.replace({ kind: "issues", filter })}
        />
      );
    case "issue":
      return <IssueDetailView id={route.id} taskId={route.taskId} />;
    case "projects":
      return <ProjectsView />;
    case "postmortems":
      return <PostmortemsView />;
    case "postmortem":
      return <PostmortemDetailView id={route.id} />;
    case "settings":
      return <SettingsView section={route.section} />;
  }
}
