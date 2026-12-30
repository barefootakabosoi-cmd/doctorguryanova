import { redirect } from "next/navigation";

export default function LegacyAiTasksRedirect() {
  redirect("/admin/business-director/tasks");
}
