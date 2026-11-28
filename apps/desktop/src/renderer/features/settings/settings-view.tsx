import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bell,
  Bot,
  CircleDot,
  Clock3,
  Copy,
  Cpu,
  DollarSign,
  Info,
  Palette,
} from "lucide-react";
import { toast } from "sonner";
import { useTheme } from "../../app/theme.ts";
import type { Theme } from "../../app/theme.ts";
import { useAppInfo, useAgentStatus, useSettings } from "../../lib/queries.ts";
import type { UpdateCheckResult } from "../../lib/types.ts";
import {
  CNY_PER_USD,
  duration,
  formatTokens,
  money,
  percent,
} from "../../lib/format.ts";
import { formatCny } from "../../lib/deepseek-pricing.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { Button } from "../../components/ui/button.tsx";
import { Field, Input } from "../../components/ui/field.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import { Segmented } from "../../components/ui/segmented.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { SectionCard } from "../../components/ui/section-card.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";

const SECTIONS = [
  { key: "notifications", label: "系统通知", icon: Bell },
  { key: "model", label: "模型", icon: Cpu },
  { key: "appearance", label: "外观", icon: Palette },
  { key: "stats", label: "运行统计", icon: Activity },
  { key: "about", label: "关于", icon: Info },
] as const;

export function SettingsView({ section = "notifications" }: { section?: string }) {
  const active = SECTIONS.find((item) => item.key === section) ?? SECTIONS[0];

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 px-4">
        <h1 className="text-title-sm font-semibold text-ink">设置</h1>
        <span className="text-micro text-ink-3">/</span>
        <span className="text-label text-ink-2">{active.label}</span>
      </header>

      <div className="flex min-h-0 flex-1 gap-6 overflow-y-auto px-6 pb-8">
        <div className="mx-auto w-full max-w-[760px]">
          {active.key === "notifications" ? <NotificationsSection /> : null}
          {active.key === "model" ? <ModelSection /> : null}
          {active.key === "appearance" ? <AppearanceSection /> : null}
          {active.key === "stats" ? <StatsSection /> : null}
          {active.key === "about" ? <AboutSection /> : null}
        </div>
      </div>
    </section>
  );
}

function NotificationsSection() {
  const { data: settings } = useSettings();
  const queryClient = useQueryClient();
  const enabled = settings?.["notify.enabled"] !== "false";

  async function set(key: string, value: boolean) {
    try {
      await call("settings.update", { patch: { [key]: value ? "true" : "false" } });
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    } catch (error) {
      toast.error(humanError(error));
    }
  }

  return (
    <SectionCard
      title="系统通知"
      description="任务进入待审批、完成或失败时，弹出 macOS 系统通知。"
    >
      <div className="flex flex-col divide-y divide-line-soft">
        <SettingRow
          label="系统通知总开关"
          hint="关闭后不再弹系统通知。"
          control={
            <Switch
              checked={enabled}
              onCheckedChange={(checked) => void set("notify.enabled", checked)}
            />
          }
        />
        <SettingRow
          label="方案待审批"
          control={
            <Switch
              checked={settings?.["notify.plan_review"] !== "false"}
              disabled={!enabled}
              onCheckedChange={(checked) => void set("notify.plan_review", checked)}
            />
          }
        />
        <SettingRow
          label="修复完成"
          control={
            <Switch
              checked={settings?.["notify.completed"] !== "false"}
              disabled={!enabled}
              onCheckedChange={(checked) => void set("notify.completed", checked)}
            />
          }
        />
        <SettingRow
          label="修复失败"
          control={
            <Switch
              checked={settings?.["notify.failed"] !== "false"}
              disabled={!enabled}
              onCheckedChange={(checked) => void set("notify.failed", checked)}
            />
          }
        />
      </div>
      <p className="mt-3 text-micro text-ink-3">
        同一任务同类提醒 60 秒内只弹一次。注意：这里只控制通知，不改变任务执行。
      </p>
    </SectionCard>
  );
}

function ModelSection() {
  const { data: settings } = useSettings();
  const { data: agent } = useAgentStatus();
  const queryClient = useQueryClient();
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setBaseUrl(settings["llm.base_url"] ?? "");
    setApiKey(settings["llm.api_key"] ?? "");
    setModel(settings["llm.model"] ?? "");
  }, [settings]);

  async function save() {
    setSaving(true);
    try {
      await call("settings.update", {
        patch: {
          "llm.base_url": baseUrl.trim(),
          "llm.api_key": apiKey.trim(),
          "llm.model": model.trim(),
        },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["agent"] }),
      ]);
      toast.success("模型配置已保存");
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard
      title="模型"
      description="Agent 使用的 API 凭据与模型。配置保存在本机 SQLite；留空回退到环境变量。"
    >
      <div className="flex flex-col gap-4">
        <Field
          label="Base URL"
          hint="DeepSeek: https://api.deepseek.com/anthropic"
        >
          <Input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://api.deepseek.com/anthropic"
            className="font-mono text-caption"
          />
        </Field>
        <Field label="API Key" hint="本地明文保存，不会上传到任何服务。">
          <Input
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="留空使用环境变量中的 key"
            className="font-mono text-caption"
          />
        </Field>
        <Field label="模型" hint="如 deepseek-flash / deepseek-v4-pro">
          <Input
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="deepseek-flash"
            className="font-mono text-caption"
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            size="sm"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? <Spinner className="text-primary-foreground" /> : null}
            保存
          </Button>
          <span className="text-micro text-ink-3">
            当前生效：{agent?.model ?? "—"} ·{" "}
            {agent?.provider === "custom" ? "自定义端点" : "Anthropic"}
          </span>
        </div>
        <p className="text-micro text-ink-3">
          新的 Agent 会话生效，不需要重启应用。
        </p>
      </div>
    </SectionCard>
  );
}

function AppearanceSection() {
  const [theme, setTheme] = useTheme();
  return (
    <SectionCard title="外观" description="浅色为默认，深色与系统主题同步切换。">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-label text-ink">主题</p>
          <p className="text-caption text-ink-3">影响整个窗口与所有浮层。</p>
        </div>
        <Segmented<Theme>
          value={theme}
          onChange={setTheme}
          options={[
            { value: "system", label: "跟随系统" },
            { value: "light", label: "浅色" },
            { value: "dark", label: "深色" },
          ]}
        />
      </div>
    </SectionCard>
  );
}

function StatsSection() {
  const { data: agent, isLoading } = useAgentStatus();
  const stats = agent?.last7d;
  const costReliable = agent?.costReliable ?? true;
  const totalTokens = stats?.tokens.total ?? 0;
  const costText = costReliable
    ? stats && stats.costUsd > 0
      ? money(stats.costUsd)
      : "—"
    : stats?.estimatedCny != null
      ? formatCny(stats.estimatedCny)
      : "以账单为准";

  return (
    <SectionCard
      title="运行统计"
      description={
        costReliable
          ? `来自本机 agent_tasks 的近 7 天数据；成本按 1 USD = ${CNY_PER_USD} CNY 估算。`
          : `来自本机 agent_tasks 的近 7 天数据；成本按 ${agent?.model ?? "DeepSeek"} 官方定价估算（含峰谷价），以服务商账单为准。`
      }
    >
      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-[68px] w-full" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard
            icon={<CircleDot className="size-3.5" />}
            label="近 7 天运行"
            value={stats ? String(stats.total) : "—"}
          />
          <StatCard
            icon={<Bot className="size-3.5" />}
            label="成功率"
            value={
              stats && stats.finished > 0
                ? percent(stats.succeeded / stats.finished)
                : "—"
            }
          />
          <StatCard
            icon={<Clock3 className="size-3.5" />}
            label="平均耗时"
            value={duration(stats?.avgMs ?? null)}
          />
          <StatCard
            icon={<DollarSign className="size-3.5" />}
            label="总成本"
            value={costText}
            title={
              costReliable
                ? `按 1 USD = ${CNY_PER_USD} CNY 估算`
                : "按 DeepSeek 官方定价估算（含峰谷价），以账单为准"
            }
          />
          <StatCard
            icon={<Cpu className="size-3.5" />}
            label="Token 用量"
            value={totalTokens > 0 ? formatTokens(totalTokens) : "—"}
            title={
              totalTokens > 0
                ? `输入 ${formatTokens(stats?.tokens.input ?? 0)} · 输出 ${formatTokens(stats?.tokens.output ?? 0)} · 缓存读 ${formatTokens(stats?.tokens.cacheRead ?? 0)} · 缓存写 ${formatTokens(stats?.tokens.cacheCreation ?? 0)}`
                : undefined
            }
          />
        </div>
      )}
    </SectionCard>
  );
}

function StatCard({
  icon,
  label,
  value,
  title,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div title={title} className="rounded-lg border border-line bg-surface px-3 py-3">
      <div className="flex items-center gap-1.5 text-micro text-ink-3">
        {icon}
        {label}
      </div>
      <p className="mt-1 text-title font-semibold text-ink tabular">{value}</p>
    </div>
  );
}

function AboutSection() {
  const { data: info } = useAppInfo();
  const { data: agent } = useAgentStatus();
  const [checking, setChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(
    null,
  );

  async function checkUpdate(): Promise<void> {
    setChecking(true);
    setUpdateResult(null);
    try {
      const result = await call<UpdateCheckResult>("updates.check");
      setUpdateResult(result);
      if (result.status === "update_available") {
        toast.success(`发现新版本 ${result.latest}`);
      }
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SectionCard title="关于" description="本地优先：数据库、工作区与 Agent 都在这台机器上。">
        <div className="flex flex-col gap-1.5 text-caption">
          <AboutRow label="DevPilot" value={info?.version ?? "—"} />
          <AboutRow label="Electron" value={info?.electron ?? "—"} />
          <AboutRow label="Claude Agent SDK" value={info?.sdkVersion ?? agent?.sdkVersion ?? "—"} />
          <AboutRow label="Claude CLI" value={agent?.cliVersion ?? "尚未运行"} />
          <AboutRow label="数据库" value={info?.dbPath ?? "—"} mono />
          <AboutRow label="Worktree" value={info?.worktreeRoot ?? "—"} mono />
        </div>
        <div className="mt-3 border-t border-line-soft pt-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(
                JSON.stringify({ info, agent }, null, 2),
              );
              toast.success("已复制诊断信息");
            }}
          >
            <Copy className="size-3.5" />
            复制诊断信息
          </Button>
        </div>
      </SectionCard>

      <SectionCard
        title="检查更新"
        description="从 GitHub Releases 获取最新版本，与当前应用版本对比。"
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={checking}
              onClick={() => void checkUpdate()}
            >
              {checking ? <Spinner className="text-primary-foreground" /> : null}
              检查更新
            </Button>
            <span className="text-micro text-ink-3">
              当前版本 {info?.version ?? "—"}
            </span>
          </div>
          {updateResult ? <UpdateStatus result={updateResult} /> : null}
        </div>
      </SectionCard>
    </div>
  );
}

function UpdateStatus({ result }: { result: UpdateCheckResult }) {
  if (result.status === "no_release") {
    return (
      <p className="text-caption text-ink-3">
        发布仓库尚未创建 Release，当前版本 {result.current}。
      </p>
    );
  }
  if (result.status === "up_to_date") {
    return (
      <p className="text-caption text-success">
        已是最新版本 {result.current}。
      </p>
    );
  }
  if (result.status === "error") {
    return (
      <p className="text-caption text-danger break-all">
        检查失败：{result.error ?? "未知错误"}
      </p>
    );
  }
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label font-medium text-ink">
          发现新版本 {result.latest}
          <span className="ml-2 font-normal text-ink-3">
            当前 {result.current}
          </span>
        </p>
        {result.url ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => window.open(result.url ?? "", "_blank")}
          >
            打开下载页
          </Button>
        ) : null}
      </div>
      {result.notes ? (
        <p className="mt-1.5 whitespace-pre-wrap text-caption text-ink-2">
          {result.notes}
        </p>
      ) : null}
    </div>
  );
}

function SettingRow({
  label,
  hint,
  control,
}: {
  label: string;
  hint?: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div>
        <p className="text-label text-ink">{label}</p>
        {hint ? <p className="text-micro text-ink-3">{hint}</p> : null}
      </div>
      {control}
    </div>
  );
}

function AboutRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span
        className={cn(
          "min-w-0 text-right break-all text-ink-2",
          mono && "font-mono text-micro",
        )}
      >
        {value}
      </span>
    </div>
  );
}
