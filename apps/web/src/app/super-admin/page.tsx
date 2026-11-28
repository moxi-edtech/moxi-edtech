import ControlPanelSection from "@/components/super-admin/ControlPanelSection";
import CrmSection from "@/components/super-admin/CrmSection";
import ManagementSection from "@/components/super-admin/ManagementSection";
import MarketingSection from "@/components/super-admin/MarketingSection";
import { getGlobalDashboardData } from "@/lib/super-admin/global-dashboard";

export const dynamic = "force-dynamic";

export default async function SuperAdminDashboard() {
  const { dashboard, charts, health, activities, schools } = await getGlobalDashboardData();

  return (
    <div className="mx-auto max-w-[1600px] space-y-6 pb-16">
      <ControlPanelSection health={health} charts={charts} activities={activities} />
      <MarketingSection />
      <ManagementSection dashboard={dashboard} charts={charts} schools={schools} />
      <CrmSection />
    </div>
  );
}
