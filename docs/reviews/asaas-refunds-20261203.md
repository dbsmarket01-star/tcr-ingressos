# Conciliação de estornos TCR

Escopo: estornos integrais concluídos desde 01/11/2026. Não emite reembolsos no Asaas. Leituras do provedor usam somente GET.

## Prova exigida

Vínculo exato de pagamento, externalReference e organização. Em parcelamentos, todas as cobranças são paginadas e somadas; DONE deve cobrir exatamente a soma real das cobranças. Diferença de arredondamento de até 2 centavos entre a soma das parcelas e o pedido local é registrada separadamente; Order.refundedInCents não excede o total local, e PaymentRefund preserva o valor real de cada cobrança. Parciais, disputas, referências incompatíveis e valores divergentes ficam para revisão, conforme a regra comercial de estorno integral. Data preferida: effectiveDate do Asaas. Na ausência, dateCreated do refund DONE é registrada com origem explícita; ela pode ser a data da solicitação, não a liquidação bancária.

## Integridade

Transação SERIALIZABLE com bloqueio de Payment e retry limitado de conflito de serialização. Pedido/tickets são preservados; USED vira CANCELED para invalidar QR, mantendo usedAt/check-ins e estado anterior no registro de conciliação. Pedido já REFUNDED nunca libera estoque novamente. Ingressos utilizados, antes cancelados, contadores inconsistentes, assentos conflitantes e eventos sem venda aberta retêm estoque e registram motivo. Contagem financeira líquida usa pedidos, não estoque retido.

OrderSeat mantém histórico via releasedAt; índice único parcial impede dois vínculos ativos para um assento. Nenhuma alteração em preço, capacidade, status do evento/lote ou regras de reserva.

Splits: somente refundedSplits.done=true entra na evidência de reversão. Não são emitidas transferências nem presumida devolução ao BTrix. O ledger de caixa continua dependendo dos lançamentos reais do extrato; relatório de vendas/estornos não é extrato bancário.

## Operação

Pedidos > Sincronizar estornos com o Asaas abre prévia somente leitura, em páginas espaçadas. Cada candidato é consultado novamente antes da prévia e da aplicação. Owner integral da TCR é obrigatório. Download de auditoria inclui exceções e resultados. O cron roda a cada cinco minutos, até dez pagamentos por lote, com rotação por última consulta, e permanece desativado até ASAAS_REFUND_RECONCILIATION_ENABLED=1. Um ciclo completo depende do volume; webhook trata novos estornos imediatamente. Falhas interrompem o lote, ficam registradas e podem ser retomadas.

## Migração e reversão

Existe migration antiga de taxas pendente; não executar migrate deploy abrangente. A migration 20261203190000_asaas_refund_reconciliation é aplicada isoladamente em transação e registrada individualmente. Não marcar a migration antiga como aplicada. Backup JSON consistente com schema/índices e SHA256 fica fora do Git, na pasta privada da auditoria. Código antigo tolera campos aditivos; eventual rollback de código preservará evidência e estornos verdadeiros. Não apagar dados conciliados para desfazer publicação.

## Verificação

Testes de política de valores/datas, parcelas desiguais, idempotência, estoque compartilhado/exclusivo, USED, evento encerrado, conflitos e migração PostgreSQL (PGlite), além dos testes existentes de pagamentos/financeiro/pedidos. QR de cliente não é validado em produção. Prévia e validação após deploy são obrigatórias antes de declarar retroativo concluído.
