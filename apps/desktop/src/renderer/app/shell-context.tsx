import { createContext, useContext } from "react";

export interface ShellActions {
  openCommand: () => void;
}

export const ShellContext = createContext<ShellActions>({
  openCommand: () => {},
});

export function useShellActions(): ShellActions {
  return useContext(ShellContext);
}
