export function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-4 rounded-lg border border-line bg-surface">
      <header className="border-b border-line-soft px-4 py-3">
        <h2 className="text-label font-semibold text-ink">{title}</h2>
        {description ? (
          <p className="mt-0.5 text-caption text-ink-3">{description}</p>
        ) : null}
      </header>
      <div className="px-4 py-3">{children}</div>
    </section>
  );
}
