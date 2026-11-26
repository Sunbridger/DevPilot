-- Project-level agent permissions; worktree mode is opt-in.
ALTER TABLE projects ADD COLUMN allow_bash INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN allow_network INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN use_worktree INTEGER NOT NULL DEFAULT 0;
