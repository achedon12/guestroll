import { EventForm } from "@/components/admin/event-form/EventForm";
import { PageHeader } from "@/components/admin/PageHeader";
import { getT } from "@/lib/i18n/server";
import { requireAdminPage } from "@/lib/auth/guard";
import { nudityAvailable } from "@/lib/moderation/nudity";

export default async function NewEventPage() {
  await requireAdminPage({ owner: true });
  const t = await getT();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={t("admin.newEvent")} />
      <EventForm nudityCheck={nudityAvailable()} />
    </div>
  );
}
