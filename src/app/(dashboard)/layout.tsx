import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { connectDatabase } from "@/lib/database/connection";
import { SystemSettingsModel } from "@/models";
import { DashboardShell } from "@/components/layout/dashboard-shell";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }

  let killSwitchActive = false;
  try {
    await connectDatabase();
    const settings = await SystemSettingsModel.findOne({ key: "global" }).lean();
    killSwitchActive =
      Boolean(settings?.emergencyKillSwitch) ||
      process.env.AUTOMATION_KILL_SWITCH === "true";
  } catch {
    killSwitchActive = process.env.AUTOMATION_KILL_SWITCH === "true";
  }

  return (
    <DashboardShell user={user} killSwitchActive={killSwitchActive}>
      {children}
    </DashboardShell>
  );
}

