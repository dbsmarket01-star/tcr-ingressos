import {beforeEach,it,expect,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
const state=vi.hoisted(()=>({callbacks:[] as Array<()=>Promise<void>>,send:vi.fn(),limit:vi.fn(),lookup:vi.fn()}));
vi.mock('next/navigation',()=>({redirect:(p:string)=>{throw new Error(`REDIRECT:${p}`)}}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-forwarded-for':'192.0.2.1'})}));
vi.mock('next/server',()=>({after:(fn:()=>Promise<void>)=>state.callbacks.push(fn)}));
vi.mock('@/features/security/distributed-rate-limit',()=>({assertDistributedRateLimit:state.limit}));
vi.mock('@/features/organizations/organization.service',()=>({getCurrentOrganizationContext:async()=>({organization:{id:'org-a'},brandName:'Fixture',brandMark:'F'})}));
vi.mock('@/features/support/support.service',()=>({resendPublicAccessEmailsByCustomerEmail:state.send,findPublicOrdersByCustomerEmail:state.lookup}));
vi.mock('@/features/orders/order.service',()=>({getOrderByCode:async()=>null}));
vi.mock('@/features/tickets/ticket.service',()=>({getTicketByCode:async()=>null}));
import Page from '@/app/meus-ingressos/page';
import {resendPublicAccessByEmailAction} from '@/features/support/public-ticket-lookup.actions';
beforeEach(()=>{vi.clearAllMocks();state.callbacks=[];state.limit.mockResolvedValue(undefined);state.send.mockResolvedValue({});});
it('does not query or reveal purchases for an email in the public URL',async()=>{
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({email:'person@example.invalid',success:'injected-claim'})}));
 expect(state.lookup).not.toHaveBeenCalled();expect(html).not.toContain('person@example.invalid');expect(html).not.toContain('/pedido/');expect(html).not.toContain('injected-claim');
 expect(html).toContain('Receber ingressos por e-mail');
});
it.each([false,true])('returns the same response before known/unknown account delivery (missing=%s)',async missing=>{
 if(missing)state.send.mockRejectedValue(new Error('private provider error'));
 const f=new FormData();f.set('email','Buyer@Example.Invalid');f.set('eventId','untrusted-event');
 await expect(resendPublicAccessByEmailAction(f)).rejects.toThrow('REDIRECT:/meus-ingressos?sent=1');
 expect(state.send).not.toHaveBeenCalled();expect(state.callbacks).toHaveLength(1);
 await state.callbacks[0]();expect(state.send).toHaveBeenCalledWith('buyer@example.invalid','org-a');
});
it('fails closed during limiter outage without revealing existence or sending mail',async()=>{
 state.limit.mockRejectedValue(new Error('database unavailable'));
 const f=new FormData();f.set('email','person@example.invalid');
 await expect(resendPublicAccessByEmailAction(f)).rejects.toThrow('REDIRECT:/meus-ingressos?sent=1');
 expect(state.callbacks).toHaveLength(0);expect(state.send).not.toHaveBeenCalled();
});
it('rejects invalid input without database or delivery work',async()=>{
 const f=new FormData();f.set('email','bad');
 await expect(resendPublicAccessByEmailAction(f)).rejects.toThrow('REDIRECT:/meus-ingressos?sent=1');
 expect(state.limit).not.toHaveBeenCalled();expect(state.send).not.toHaveBeenCalled();
});
