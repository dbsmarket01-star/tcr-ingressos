import { NextResponse } from "next/server";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import { getRecurringCustomerReport } from "@/features/dashboard/recurring-customer-report";
import { buildRecurringCustomersPdf } from "@/features/reports/recurring-customers-pdf";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const admin = await requirePermission("REPORTS");
  const query = new URL(request.url).searchParams;
  const report = await getRecurringCustomerReport(admin.organizationId, {
    startDate: query.get("startDate") ?? undefined,
    endDate: query.get("endDate") ?? undefined,
    eventId: query.get("eventId") ?? undefined
  }, getAdminAllowedEventIds(admin));
  return new NextResponse(buildRecurringCustomersPdf(report), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="clientes-recorrentes-${report.period.startDate}-a-${report.period.endDate}.pdf"`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
