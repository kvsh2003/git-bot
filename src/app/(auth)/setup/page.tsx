import { redirect } from "next/navigation";

export default function SetupAdminPage() {
  // Public browser admin creation is disabled; Super Admin is provisioned via DB / INIT_ADMIN_* env / CLI.
  redirect("/login");
}
