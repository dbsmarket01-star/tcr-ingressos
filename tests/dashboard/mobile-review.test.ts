import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdminRole } from "@prisma/client";
import { getAdminNavGroupsForRole } from "@/lib/navigation";
import { AdminSideNav } from "@/components/admin/AdminSideNav";
import { getDailySalesPage, MOBILE_DAYS_PER_PAGE } from "@/components/admin/DashboardDailySalesChart";
import { readFileSync } from "node:fs";
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/orders", useRouter: () => ({ prefetch: vi.fn() }) }));

describe("producer mobile parity", () => {
  it.each(Object.values(AdminRole))("keeps the same permitted destinations for %s on mobile and desktop", role => {
    const groups = getAdminNavGroupsForRole(role, { isPlatformHost: false });
    const render = (compact: boolean) => renderToStaticMarkup(React.createElement(AdminSideNav, { groups, compact }));
    const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    expect(links(render(true))).toEqual(links(render(false)));
    expect(links(render(true)).length).toBeGreaterThan(0);
  });
  it("covers each of the thirty days exactly once, including days 8 and 10", () => {
    const days = Array.from({ length: 30 }, (_, i) => i + 1);
    const pages = Array.from({ length: 5 }, (_, i) => getDailySalesPage(days, MOBILE_DAYS_PER_PAGE, i));
    expect(pages.flatMap(page => page.days)).toEqual(days);
    expect(pages.every(page => page.days.length <= 7)).toBe(true);
  });
  it("does not hide the lost-opportunity table with the replacement order cards", () => {
    const css = readFileSync("app/styles.css", "utf8");
    expect(css).not.toMatch(/\.adminShell:has\(\.ordersDeskPage\)\s+\.ordersDeskTable\s*\{\s*display:\s*none/);
    expect(css).toContain(".ordersTablePanel .ordersDeskTable { display: none; }");
  });
});
