-- Merge record for completed worktree tasks.
ALTER TABLE agent_tasks ADD COLUMN merged_at INTEGER;
ALTER TABLE agent_tasks ADD COLUMN merge_commit TEXT;
ALTER TABLE agent_tasks ADD COLUMN merged_branch TEXT;
