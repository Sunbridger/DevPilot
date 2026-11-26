import type { DropdownOption } from "../../components/ui/dropdown.tsx";
import { SeverityIcon } from "../../components/ui/severity-icon.tsx";

export const SEVERITY_OPTIONS: DropdownOption[] = [
  { value: "critical", label: "临界", icon: <SeverityIcon severity="critical" /> },
  { value: "high", label: "高", icon: <SeverityIcon severity="high" /> },
  { value: "medium", label: "中", icon: <SeverityIcon severity="medium" /> },
  { value: "low", label: "低", icon: <SeverityIcon severity="low" /> },
  { value: "info", label: "信息", icon: <SeverityIcon severity="info" /> },
];

export const SEVERITY_FILTER_OPTIONS: DropdownOption[] = [
  { value: "", label: "全部严重度" },
  ...SEVERITY_OPTIONS,
];
