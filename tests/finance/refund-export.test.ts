import {it,expect,vi} from 'vitest';
import {writeFileSync} from 'node:fs';
vi.mock('@/features/auth/auth.service',()=>({requirePermission:vi.fn(),getAdminAllowedEventIds:vi.fn()}));
vi.mock('@/features/finance/finance-report.service',()=>({getFinanceReport:vi.fn()}));
import {buildFinanceEventsPdf} from '@/app/admin/finance/export/pdf/route';
it('labels refund report and hides fees for a restricted sales viewer',()=>{
 const report:any={filters:{startDate:'2026-11-01',endDate:'2026-12-03',eventId:'orders-export-filters'},events:[{id:'orders-export-filters',title:'Estornos confirmados'}],lots:[],totals:{paidOrders:3,ticketsIssued:12,ticketNetInCents:100000,serviceFeeInCents:20000,cardInterestInCents:1250},byMethod:[],byEvent:[{id:'event',title:'Rodrigo Teaser em São Caetano do Sul',venueName:'Teatro de exemplo',city:'São Caetano do Sul',state:'SP',tickets:12,ticketNetInCents:100000,serviceFeeInCents:20000,cardInterestInCents:1250}]};
 const pdf=buildFinanceEventsPdf(report,false,true);expect(pdf.toString()).toContain('Estornos por evento');writeFileSync('/private/tmp/tcr-refund-report-sample.pdf',pdf);
 const restricted=buildFinanceEventsPdf(report,true,true).toString();expect(restricted).not.toContain('Juros cart');expect(restricted).not.toContain('Taxa da bilheteria');
});
