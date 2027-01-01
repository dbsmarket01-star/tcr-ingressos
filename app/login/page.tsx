import Link from "next/link";
import { redirect } from "next/navigation";
import { PasswordInput } from "@/components/forms/PasswordInput";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { loginAction } from "@/features/auth/auth.actions";
import { getAdminLandingPath, getCurrentAdmin } from "@/features/auth/auth.service";
import { getCurrentOrganizationContext } from "@/features/organizations/organization.service";

type LoginPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const admin = await getCurrentAdmin();

  if (admin) {
    redirect(getAdminLandingPath(admin.role));
  }

  const params = searchParams ? await searchParams : {};
  const hasError = params.error === "invalid";
  const wasReset = params.reset === "1";
  const organizationContext = await getCurrentOrganizationContext();
  const isPlatformHost = organizationContext.isPlatformHost;
  const loginBrandLabel = isPlatformHost ? organizationContext.platformName : organizationContext.brandName;
  const loginPlaceholderDomain = isPlatformHost
    ? organizationContext.platformHost || "ingresaas.app.br"
    : organizationContext.organization.adminDomain || organizationContext.organization.publicDomain || "sua-operacao.com.br";

  return (
    <main className="loginShell loginShellAdmin">
      <section className="loginPanel adminLoginPanel">
        <div className="loginFormArea">
          <Link className="brand loginBrand loginBrandDark" href="/">
            {organizationContext.brandLogoUrl ? (
              <img alt={loginBrandLabel} className="brandLogo" src={organizationContext.brandLogoUrl} />
            ) : (
              <span className="brandMark">{organizationContext.brandMark}</span>
            )}
            {!organizationContext.brandLogoUrl ? <span>{loginBrandLabel}</span> : null}
          </Link>

          <div>
            <p className="publicBadge">Acesso interno</p>
            <h2>{isPlatformHost ? `Acesso à ${organizationContext.platformName}` : "Bem-vindo de volta"}</h2>
            <p className="muted">
              {isPlatformHost
                ? `Entre para administrar a plataforma, organizar os clientes e proteger o acesso de cada operação em um só lugar.`
                : `Entre para acompanhar vendas, check-in, pedidos, leads e a operação da ${organizationContext.brandName} em um só lugar.`}
            </p>
          </div>

          {isPlatformHost ? (
            <div className="platformLoginSignals" aria-label="Escopos da plataforma">
              <span>Painel master</span>
              <span>Operações filhas</span>
              <span>Governança central</span>
              <span>Login por cliente</span>
            </div>
          ) : null}

          {params.error === "limited" ? <ErrorNotice message="Muitas tentativas ou acesso temporariamente indisponível. Aguarde alguns minutos e tente novamente." /> : null}

          {hasError ? <ErrorNotice message="E-mail ou senha inválidos. Confira os dados e tente novamente." /> : null}

          {wasReset ? (
            <div className="successBox">Senha redefinida com sucesso. Entre com a nova senha.</div>
          ) : null}

          <form action={loginAction} className="form">
            <label className="field">
              <span>E-mail</span>
              <input
                autoComplete="email"
                name="email"
                placeholder={`admin@${loginPlaceholderDomain}`}
                required
                type="email"
              />
            </label>

            <label className="field">
              <span>Senha</span>
              <PasswordInput
                autoComplete="current-password"
                name="password"
                placeholder="Sua senha"
                required
              />
            </label>

            <button className="button fullButton" type="submit">
              Entrar no painel
            </button>
          </form>

          <div className="loginSupportBox">
            <Link className="secondaryButton fullButton" href="/login/forgot">
              Recuperar senha
            </Link>
            <p>
              {isPlatformHost
                ? "Use este acesso para administrar a Ingresaas, cadastrar operações filhas e acompanhar a expansão da plataforma."
                : "Novos acessos internos devem ser liberados pelo proprietário dentro do painel, em Usuários."}
            </p>
          </div>

          {isPlatformHost ? (
            <div className="platformAccessNotice">
              <strong>Acesso dos clientes</strong>
              <p>O cliente da bilheteria entra com login e senha próprios. A Ingresaas separa o painel master, os dados da operação e os níveis de permissão da equipe.</p>
            </div>
          ) : null}
        </div>

        <div className="loginIntro loginAdminShowcase">
          <div className="loginShowcaseHeader">
            <span className="loginShowcasePill">
              {isPlatformHost ? "Painel master da plataforma" : "Plataforma de gerenciamento de eventos"}
            </span>
          </div>

          <div className="loginIntroCopy">
            <h1>
              {isPlatformHost
                ? "O painel que sustenta várias bilheterias embaixo da mesma base."
                : "Seu painel de operação com leitura mais clara e ritmo de evento real."}
            </h1>
            <p>
              {isPlatformHost
                ? `A ${organizationContext.platformName} centraliza o motor da plataforma, enquanto cada operação filha mantém domínio, eventos e equipe próprios.`
                : "Centralize bilheteria, equipe, atendimento e acompanhamento comercial com uma experiência mais segura para quem opera e mais profissional para quem vende."}
            </p>
          </div>

          {isPlatformHost ? (
            <div className="platformLoginTimeline" aria-label="Fluxo de uso da plataforma">
              <article>
                <strong>1. Entra no master</strong>
                <span>Administra a plataforma e acompanha a prontidão das filhas.</span>
              </article>
              <article>
                <strong>2. Cria o cliente</strong>
                <span>Define domínio, identidade, usuário inicial e a base mínima de acesso.</span>
              </article>
              <article>
                <strong>3. Entra na rotina</strong>
                <span>Salta para eventos, pedidos, financeiro e operação diária quando precisar.</span>
              </article>
            </div>
          ) : null}

          <div className="loginFeatureStack" aria-label="Recursos do painel">
            <article className="loginFeatureCard">
              <strong>{isPlatformHost ? "Operações separadas" : "Análises em tempo real"}</strong>
              <span>
                {isPlatformHost
                  ? "Cada bilheteria roda com seu próprio domínio, sua própria identidade e seus próprios eventos."
                  : "Acompanhe faturamento, pedidos e desempenho por evento."}
              </span>
            </article>
            <article className="loginFeatureCard">
              <strong>{isPlatformHost ? "Motor único" : "Check-in com QR Code"}</strong>
              <span>
                {isPlatformHost
                  ? "Pagamentos, ingressos, leads, QR Code e check-in continuam rodando na mesma base técnica."
                  : "Validação rápida para portaria e operação no dia do evento."}
              </span>
            </article>
            <article className="loginFeatureCard">
              <strong>{isPlatformHost ? "Governança da plataforma" : "Gestão de equipe"}</strong>
              <span>
                {isPlatformHost
                  ? "Acompanhe bilheterias filhas, domínios, branding e prontidão operacional a partir de um só painel master."
                  : "Libere acessos internos e, quando precisar, restrinja por evento."}
              </span>
            </article>
            {isPlatformHost ? (
              <article className="loginFeatureCard">
                <strong>Segurança dos dados</strong>
                <span>Os acessos de clientes e equipes ficam separados por operação, protegendo dados, relatórios e configurações de cada bilheteria.</span>
              </article>
            ) : null}
          </div>

          {isPlatformHost ? (
            <div className="platformLoginFootnote">
              <strong>Fluxo recomendado</strong>
              <span>Entre no painel master, abra Operações e gerencie cada bilheteria filha pelo domínio e painel próprios.</span>
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
