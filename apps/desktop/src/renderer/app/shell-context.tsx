import { createContext, useContext } from "react";

export interface ShellActions {
  openCreateIssue: (projectId?: string) => void;
  openCommand: () => void;
}

export const ShellContext = createContext<ShellActions>({
  openCreateIssue: () => {},
  openCommand: () => {},
});

export function useShellActions(): ShellActions {
  return useContext(ShellContext);
}
