import Link from "next/link";
import { AdminMobileMenu } from "./AdminMobileMenu";
import { AdminSessionRestoreGuard } from "./AdminSessionRestoreGuard";
import { AdminSideNav } from "@/components/admin/AdminSideNav";
import { logoutAction } from "@/features/auth/auth.actions";
import { getAdminLandingPath, getCurrentAdmin } from "@/features/auth/auth.service";
import { getCurrentOrganizationContext, getOrganizationBrandingById } from "@/features/organizations/organization.service";
import { getAdminNavGroupsForRole } from "@/lib/navigation";

type AdminShellProps = {
  title: string;
  description: string;
  children: React.ReactNode;
  headerVariant?: "default" | "minimal";
  hideSidebarIntro?: boolean;
};

export async function AdminShell({
  title,
  description,
  children,
  headerVariant = "default",
  hideSidebarIntro = false
}: AdminShellProps) {
  const [admin, currentOrganizationContext] = await Promise.all([
    getCurrentAdmin(),
    getCurrentOrganizationContext()
  ]);
  const navGroups = admin ? getAdminNavGroupsForRole(admin.role, { isPlatformHost: currentOrganizationContext.isPlatformHost }) : [];
  const adminOrganization = admin?.organizationId === currentOrganizationContext.organization.id
    ? currentOrganizationContext.organization
    : admin?.organizationId
      ? await getOrganizationBrandingById(admin.organizationId)
      : currentOrganizationContext.organization;
  const isPlatformHost = currentOrganizationContext.isPlatformHost;
  const brandName = isPlatformHost
    ? currentOrganizationContext.platformName
    : adminOrganization?.name || currentOrganizationContext.brandName;
  const brandMark = brandName.trim().charAt(0).toUpperCase() || "I";
  const publicSiteHref = isPlatformHost ? currentOrganizationContext.platformAppUrl || "/" : currentOrganizationContext.publicBaseUrl || "/";
  const sidebarEyebrow = isPlatformHost ? "Central da plataforma" : "Central de operação";
  const sidebarText = isPlatformHost
    ? "Use o Dashboard para ver a plataforma e Operações para criar e administrar clientes."
    : "Eventos, pedidos, leads, check-in e financeiro em um painel mais organizado para a equipe.";
  const pulseTitle = isPlatformHost ? "Plataforma em evolução" : "Operação em andamento";
  const pulseText = isPlatformHost
    ? "A Ingresaas governa os clientes e cada bilheteria filha segue com domínio, equipe e identidade próprios."
    : `${brandName} opera com domínio, equipe e rotina próprios.`;
  const headerActionHref = isPlatformHost ? "/admin/operations" : null;
  const headerActionLabel = isPlatformHost ? "Gerir operações" : null;
  const adminHomeHref = admin ? getAdminLandingPath(admin.role) : "/admin";

  return (
    <main className="adminShell">
      <AdminSessionRestoreGuard />
      <AdminMobileMenu>
        <summary>
          <span className="adminMobileBrand">
            {currentOrganizationContext.brandLogoUrl ? (
              <img alt={brandName} className="brandLogo" src={currentOrganizationContext.brandLogoUrl} />
            ) : (
              <span className="brandMark">{brandMark}</span>
            )}
            {!currentOrganizationContext.brandLogoUrl ? <strong>{brandName}</strong> : null}
          </span>
          <span className="adminMobileMenuButton">Menu</span>
        </summary>
        <div className="adminMobileMenuPanel">
          <section className="adminMobileAccount" aria-label="Sua conta">
            <div><span>Conta conectada</span><strong>{admin?.name}</strong><small>{admin?.email}</small></div>
            <form action={logoutAction}><button className="secondaryButton" type="submit">Sair da conta</button></form>
            <Link className="adminMobileSiteLink" href={headerActionHref || publicSiteHref}>{headerActionLabel || "Ver site"}</Link>
          </section>
          {!hideSidebarIntro ? (
            <div className="adminMobileIntro">
              <span>{sidebarEyebrow}</span>
              <p>{sidebarText}</p>
            </div>
          ) : null}
          <AdminSideNav groups={navGroups} compact />
        </div>
      </AdminMobileMenu>

      <aside className="sidebar">
        <Link className="brand sidebarBrand" href={adminHomeHref}>
          {currentOrganizationContext.brandLogoUrl ? (
            <img
              alt={brandName}
              className="brandLogo"
              src={currentOrganizationContext.brandLogoUrl}
            />
          ) : (
            <span className="brandMark">{brandMark}</span>
          )}
          {!currentOrganizationContext.brandLogoUrl ? <span>{brandName}</span> : null}
        </Link>
        {!hideSidebarIntro ? (
          <div className="sidebarIntro">
            <span className="eyebrow">{sidebarEyebrow}</span>
            <p>{sidebarText}</p>
          </div>
        ) : null}
        <AdminSideNav groups={navGroups} />
      </aside>

      <section className="adminMain">
        <header className={`adminHeader ${headerVariant === "minimal" ? "adminHeaderMinimal" : ""}`}>
          {headerVariant === "default" ? (
            <div>
              <h1>{title}</h1>
              <p>{description}</p>
            </div>
          ) : (
            <div className="adminHeaderMinimalCopy">
              <span>{title}</span>
            </div>
          )}
          <div className="adminHeaderActions">
            {admin ? (
              <div className="adminUserBadge">
                <strong>{admin.name}</strong>
                <span>{admin.role}</span>
              </div>
            ) : null}
            {headerVariant === "default" ? (
              <div className="adminHeaderPulse">
                <strong>{pulseTitle}</strong>
                <span>{pulseText}</span>
              </div>
            ) : null}
            {headerActionHref && headerActionLabel ? (
              <Link className="secondaryButton" href={headerActionHref}>
                {headerActionLabel}
              </Link>
            ) : null}
            {!isPlatformHost ? (
              <Link className="secondaryButton" href={publicSiteHref}>
                Ver site
              </Link>
            ) : null}
            <form action={logoutAction}>
              <button className="secondaryButton" type="submit">
                Sair
              </button>
            </form>
          </div>
        </header>
        {children}
      </section>
    </main>
  );
}
