import { redirect } from "next/navigation";

export default function LegacyAiSettingsRedirect() {
  redirect("/admin/business-director/integrations");
}
