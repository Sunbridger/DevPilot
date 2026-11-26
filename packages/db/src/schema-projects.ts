import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  path: text("path").notNull(),
  gitUrl: text("git_url"),
  defaultBranch: text("default_branch").notNull(),
  baseRef: text("base_ref"),
  techStack: text("tech_stack").notNull().default("[]"),
  commands: text("commands").notNull().default("{}"),
  allowBash: integer("allow_bash").notNull().default(1),
  allowNetwork: integer("allow_network").notNull().default(1),
  useWorktree: integer("use_worktree").notNull().default(0),
  enabled: integer("enabled").notNull().default(1),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
