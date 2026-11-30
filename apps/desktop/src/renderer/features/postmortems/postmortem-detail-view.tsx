import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { navActions } from "../../app/navigation.ts";
import { usePostmortem } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { dateTime } from "../../lib/format.ts";
import type { KnowledgeStatus } from "../../lib/types.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Textarea } from "../../components/ui/field.tsx";
import { Markdown } from "../../components/ui/markdown.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Menu, MenuItem } from "../../components/ui/menu.tsx";
import { bodyOfContent, withTitleHeading } from "./postmortem-content.ts";
import { PostmortemFilePreview } from "./postmortem-file-preview.tsx";
import { DocSection } from "./postmortem-section.tsx";
import { KnowledgeStatusBadge } from "./knowledge-status.tsx";

export function PostmortemDetailView({ id }: { id: string }) {
  const { data: doc, isLoading } = usePostmortem(id);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!doc || editing) return;
    setTitle(doc.title);
    setSummary(doc.summary ?? "");
    setContentMd(bodyOfContent(doc.contentMd));
  }, [doc, editing]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["postmortem", id] });
    await queryClient.invalidateQueries({ queryKey: ["postmortems"] });
  }

  async function save() {
    if (saving || !title.trim()) return;
    setSaving(true);
    try {
      await call("knowledge.update", {
        id,
        title,
        summary,
        contentMd: withTitleHeading(title, contentMd),
      });
      setEditing(false);
      await refresh();
      toast.success("复盘已保存");
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setSaving(false);
    }
  }

  async function setStatus(status: KnowledgeStatus) {
    try {
      await call("knowledge.setStatus", { id, status });
      await refresh();
    } catch (error) {
      toast.error(humanError(error));
    }
  }

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    try {
      await call("knowledge.delete", { id });
      await queryClient.invalidateQueries({ queryKey: ["postmortems"] });
      toast.success("复盘已删除");
      navActions.navigate({ kind: "postmortems" });
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  const dirty = doc
    ? title !== doc.title ||
      summary !== (doc.summary ?? "") ||
      contentMd !== bodyOfContent(doc.contentMd)
    : false;

  useEffect(() => {
    if (!editing) return;
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, save]);

  if (isLoading || !doc) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex min-h-13 shrink-0 items-start gap-2 border-b border-line px-6 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-title font-medium text-ink">
              {doc.title}
            </h1>
            <KnowledgeStatusBadge status={doc.status} />
            <span className="shrink-0 text-caption text-ink-3">
              {doc.rootCauseConfidence === "verified" ? "根因已验证" : "根因推测"}
            </span>
          </div>
          <p className="truncate text-caption text-ink-3">
            {[doc.projectName, doc.issueTitle, dateTime(doc.updatedAt)]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {editing ? null : (
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              编辑
            </Button>
          )}
          {doc.status === "draft" ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void setStatus("approved")}
            >
              确认启用
            </Button>
          ) : null}
          {doc.status === "approved" ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void setStatus("archived")}
            >
              停用
            </Button>
          ) : null}
          {doc.status === "archived" ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void setStatus("approved")}
            >
              重新启用
            </Button>
          ) : null}
          <Menu
            align="end"
            trigger={
              <IconButton aria-label="复盘操作">
                <MoreHorizontal className="size-4" />
              </IconButton>
            }
          >
            <MenuItem danger onClick={() => setConfirmDelete(true)}>
              <span className="inline-flex items-center gap-2">
                <Trash2 className="size-3.5" /> 删除复盘
              </span>
            </MenuItem>
          </Menu>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 [scrollbar-gutter:stable]">
        {editing ? (
          <div className="mx-auto flex max-w-[840px] flex-col gap-3">
            <DocSection
              title="标题"
              hint={`${title.length} 字 · 页面标题，也是正文的一级标题`}
            >
              <Textarea
                aria-label="标题"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={300}
                className="field-sizing-content min-h-[44px] resize-none"
              />
            </DocSection>
            <DocSection
              title="摘要"
              hint={`${summary.length} 字 · 列表与规划时使用，建议 80 字以内`}
            >
              <Textarea
                aria-label="摘要"
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
                maxLength={500}
                className="field-sizing-content min-h-[64px] resize-none"
              />
            </DocSection>
            <DocSection title="正文" hint="Markdown，保存后立即生效">
              <Textarea
                aria-label="正文"
                value={contentMd}
                onChange={(event) => setContentMd(event.target.value)}
                className="min-h-[420px] font-mono text-caption"
              />
            </DocSection>
            <PostmortemFilePreview
              docId={doc.id}
              projectId={doc.projectId}
              status={doc.status}
              title={title}
              summary={summary}
              tags={doc.tags}
              contentMd={withTitleHeading(title, contentMd)}
              kind={doc.kind}
            />
            <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t border-line bg-canvas px-4 py-3">
              <span className="mr-auto text-caption text-ink-3">
                {dirty ? "未保存" : "没有修改"}
              </span>
              <Button
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  setTitle(doc.title);
                  setSummary(doc.summary ?? "");
                  setContentMd(bodyOfContent(doc.contentMd));
                }}
              >
                取消
              </Button>
              <Button
                variant="primary"
                disabled={!title.trim() || saving || !dirty}
                onClick={() => void save()}
              >
                {saving ? <Spinner className="text-primary-foreground" /> : null}
                保存
              </Button>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-[840px] flex-col gap-3">
            <DocSection title="摘要" hint="列表与规划时使用">
              {doc.summary ? (
                <p className="text-body leading-6 text-ink-2">
                  {doc.summary}
                </p>
              ) : (
                <p className="text-caption text-ink-3">（无摘要）</p>
              )}
            </DocSection>
            <DocSection title="正文" hint="Markdown">
              <Markdown>{bodyOfContent(doc.contentMd)}</Markdown>
            </DocSection>
            {doc.kind === "topic" && doc.sources?.length ? (
              <DocSection
                title="来源复盘"
                hint={`${doc.sources.length} 篇原始复盘`}
              >
                <ul className="flex flex-col gap-2">
                  {doc.sources.map((source) => (
                    <li key={source.id}>
                      <button
                        type="button"
                        className="text-left text-label text-ink hover:text-accent"
                        onClick={() =>
                          navActions.navigate({
                            kind: "postmortem",
                            id: source.id,
                          })
                        }
                      >
                        {source.title}
                      </button>
                      <span className="ml-2 font-mono text-micro text-ink-3">
                        {source.id}
                      </span>
                    </li>
                  ))}
                </ul>
              </DocSection>
            ) : null}
            <PostmortemFilePreview
              docId={doc.id}
              projectId={doc.projectId}
              status={doc.status}
              title={doc.title}
              summary={doc.summary ?? ""}
              tags={doc.tags}
              contentMd={doc.contentMd}
              kind={doc.kind}
            />
          </div>
        )}
      </div>

      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="删除复盘"
        description="删除后无法恢复，也不会再参与规划注入。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              取消
            </Button>
            <Button variant="danger" disabled={deleting} onClick={() => void remove()}>
              {deleting ? <Spinner className="text-white" /> : null}
              删除
            </Button>
          </>
        }
      >
        <p className="text-label text-ink-2">{doc.title}</p>
      </Dialog>
    </section>
  );
}
