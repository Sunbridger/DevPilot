/** 仅在绑定变化时才发送 projectId；worker 对已绑定来源的问题会拒绝任何 projectId 写入。 */
export function projectPatch(
  current: string | null | undefined,
  next: string | null | undefined,
): { projectId?: string | null } {
  const currentId = current ?? null;
  const nextId = next || null;
  return nextId === currentId ? {} : { projectId: nextId };
}
