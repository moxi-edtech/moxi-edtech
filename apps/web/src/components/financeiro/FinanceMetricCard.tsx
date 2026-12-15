"use client";

import { AlertCircle, Clock, TrendingUp, Wallet } from "lucide-react";
import { OperationalMetricCard } from "@/components/shared/OperationalMetricCard";

const icons = { wallet: Wallet, trend: TrendingUp, alert: AlertCircle, clock: Clock } as const;

type Props = {
  label: string;
  value: string | number | null;
  icon: keyof typeof icons;
  description?: string;
  needsAttention?: boolean;
};

// Only serializable props cross the server/client boundary.
export function FinanceMetricCard({ icon, ...props }: Props) {
  return <OperationalMetricCard {...props} icon={icons[icon]} />;
}
