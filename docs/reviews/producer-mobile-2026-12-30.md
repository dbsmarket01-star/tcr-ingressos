# Revisão mobile do painel do produtor — 30/12/2026

## Estado da entrega
Etapa 1 implementada localmente. A revisão completa de todos os módulos e sessões reais ainda não está concluída. Não alterar esta indicação só por obter build/deploy verde.

## Diagnóstico e correções
- A regra de ocultação `.ordersDeskTable` no celular atingia também a tabela de oportunidades perdidas. Restrita à lista de pedidos, que possui cartões substitutos. Oportunidades passam a ter cartões com rótulos e título integral até 860px.
- Gráfico administrativo paginava em sete dias somente até 640px, diferente do restante do layout mobile (860px). Breakpoints alinhados; desktop mantém 14 dias por página e consulta mantém seu comportamento desktop.
- Perda de foco apagava o resumo selecionado no celular. Seleção mantida em ambos os gráficos mobile, com estado acessível `aria-pressed` e instrução de toque. Nenhum cálculo alterado.
- Menu mobile nativo ganha fechamento por Escape (retorna foco ao acionador) e toque fora, sem substituir menus/permissões ou depender de JavaScript para abrir.
- Alvos do paginador/menu com mínimo de 44px. Campos do painel em 16px no celular para evitar zoom automático de formulário no iOS; requer confirmação no dispositivo real.

## Evidências
- TypeScript sem erros.
- 46 testes de dashboard, autenticação, logout e visibilidade de pagamentos passaram. Inclui paridade dos destinos mobile/desktop para os sete papéis existentes.
- Dois testes antigos de consulta foram atualizados para as regras já vigentes: meios de pagamento não visíveis por padrão e texto atual para nenhum evento permitido.
- Fixture local usando os componentes reais, CSS integral e dados fictícios: larguras 360, 390, 412 e 768, sem overflow horizontal observado; 30 dias paginados em 5 telas; conferidos extremos e dia 8; resumo íntegro e persistente; gráfico de consulta sem taxas; fechamento do menu por Escape/toque fora.
- Desktop conferido com tabela mantida e tamanhos de paginação preservados. Tooltip desktop já pode gerar overflow fora da tela na fixture quando está oculto; não foi modificado por esta etapa.
- Navegador usado: Chrome com largura ajustada. Não equivale a teste em Safari/iPhone físico, Android físico ou gesto touch nativo.
- Sessão real de Diego permitiu leitura inicial de Pedidos, depois expirou ao abrir Dashboard. Reautenticação solicitada. Sem mudar senhas ou simular sessões de outros usuários.

## Proteções preservadas
Nenhuma alteração em cálculos, pagamentos, splits, banco, estoque, preços, filtros de servidor ou autorização. Lívia/Carlos continuam sujeitos ao escopo existente; meios de pagamento seguem whitelist vigente de Diego/Pietro/Lucas. Testes não representam login real nesses cinco acessos.

## Pendências obrigatórias antes de declarar revisão completa
- Revalidar no domínio real após publicação: Dashboard (7 e 30 dias), Pedidos/filtros/exportar PDF, oportunidades e menu/logout.
- Sessões reais de Diego, Pietro, Lucas, Lívia e Carlos; confirmar evento permitido e ausência de taxas nos perfis restritos. Não alterar credenciais para testar.
- iOS Safari e Android Chrome reais, teclado, rotação, gesto horizontal/vertical, downloads e retorno após logout.
- Exercitar os demais módulos abaixo, sem envio de mensagens, alteração de vendas, estornos ou outras mutações de produção de teste.

## Inventário de rotas (levantamento de código, não confirmação funcional)
| Rota | Revisão realizada | Validação real |
|---|---|---|
| `/admin/[...notFound]` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/account` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/assistant` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/audit` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/check-in` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/crm` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/crm/whatsapp/knowledge` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/crm/whatsapp` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/customers` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]/edit` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]/leads` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]/lots/[lotId]/edit` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]/lots` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]/map` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]/reports/buyers` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/[eventId]/seat-map` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events/new` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/events` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/final-presale` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/finance/account1` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/finance` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/home-list` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/launch` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/leads` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/manual-sales` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/marketing/email/campaigns` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/marketing/email/events` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/marketing/email` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/marketing/seo` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/marketing/whatsapp/[id]` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/marketing/whatsapp/cart-recovery` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/marketing/whatsapp` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/operations/[operationId]` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/operations` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/orders/[code]` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/orders` | Componentes compartilhados/etapa 1 | Pendente |
| `/admin/orders/refunds` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin` | Componentes compartilhados/etapa 1 | Pendente |
| `/admin/production` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/reports/lots` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/seat-maps` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/settings` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/site-antigo/[[...path]]` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/support` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/tickets` | Inventariada; cobertura funcional pendente | Pendente |
| `/admin/users` | Inventariada; cobertura funcional pendente | Pendente |
