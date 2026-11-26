import { CheckCircle2, XCircle, MinusCircle } from "lucide-react";
import type { CommandResult } from "../../lib/types.ts";
import { duration } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";

function Verdict({ result }: { result: CommandResult | null }) {
  if (!result) {
    return (
      <span className="inline-flex items-center gap-1 text-ink-3">
        <MinusCircle className="size-3.5" /> 未运行
      </span>
    );
  }
  return result.exitCode === 0 ? (
    <span className="inline-flex items-center gap-1 text-success">
      <CheckCircle2 className="size-3.5" /> 通过
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-danger">
      <XCircle className="size-3.5" /> 失败
    </span>
  );
}

export function VerifyCard({
  baseline,
  verify,
}: {
  baseline: CommandResult | null;
  verify: CommandResult | null;
}) {
  const verified =
    baseline && verify && baseline.exitCode !== 0 && verify.exitCode === 0;
  const suspected = verify && !verified;

  return (
    <section className="rounded-lg border border-line bg-surface">
      <header className="flex items-center gap-2 border-b border-line-soft px-4 py-2.5">
        <span className="text-label font-semibold text-ink">自测结果</span>
        {verified ? (
          <span className="text-micro font-medium text-success">根因已验证</span>
        ) : suspected ? (
          <span className="text-micro font-medium text-warning">结果可疑</span>
        ) : null}
      </header>
      <div className="grid grid-cols-2 divide-x divide-line-soft">
        <CommandResultView title="修改前 · baseline" result={baseline} />
        <CommandResultView title="修改后 · test" result={verify} />
      </div>
      <p className="border-t border-line-soft px-4 py-2 text-micro text-ink-3">
        判定只比较退出码：修改前失败且修改后通过，才算根因被验证；全绿只说明没有回归。
      </p>
    </section>
  );
}

function CommandResultView({
  title,
  result,
}: {
  title: string;
  result: CommandResult | null;
}) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="text-caption font-medium text-ink-2">{title}</span>
        <Verdict result={result} />
      </div>
      <div className="flex items-center gap-3 text-micro text-ink-3">
        <span className="tabular">exit {result?.exitCode ?? "—"}</span>
        <span>{result ? duration(result.durationMs) : "—"}</span>
      </div>
      {result?.output ? (
        <details className="group">
          <summary className="cursor-pointer text-micro text-ink-3 hover:text-ink">
            查看输出
          </summary>
          <pre
            className={cn(
              "mt-1.5 max-h-64 overflow-auto rounded-md bg-app p-2 font-mono text-micro leading-4 whitespace-pre-wrap",
              result.exitCode === 0 ? "text-ink-2" : "text-danger",
            )}
          >
            {result.output}
          </pre>
        </details>
      ) : null}
    </div>
  );
}
