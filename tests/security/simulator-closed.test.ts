import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const db=vi.hoisted(()=>({order:{findUnique:vi.fn()},payment:{update:vi.fn()}}));
vi.mock('@/lib/prisma',()=>({prisma:db}));
import {POST} from '@/app/api/webhooks/payments/simulated/route';
import {approveSimulatedPaymentAction,failSimulatedPaymentAction} from '@/features/payments/payment.actions';
import {approvePaymentByOrderCode,failPaymentByOrderCode} from '@/features/payments/payment.service';
describe('simulator production and provider isolation',()=>{
 beforeEach(()=>vi.clearAllMocks());afterEach(()=>vi.unstubAllEnvs());
 it('anonymous webhook never invokes a payment service',async()=>{
  const r=await POST(new Request('https://fixture.invalid',{method:'POST',body:'malformed'}));
  expect(r.status).toBe(404);expect(db.payment.update).not.toHaveBeenCalled();
 });
 it.each([approveSimulatedPaymentAction,failSimulatedPaymentAction])('blocks server actions in production even with flag enabled',async action=>{
  vi.stubEnv('NODE_ENV','production');vi.stubEnv('SHOW_PAYMENT_SIMULATOR','true');
  const f=new FormData();f.set('orderCode','TEST');
  await expect(action(f)).rejects.toThrow('indisponível');expect(db.order.findUnique).not.toHaveBeenCalled();
 });
 it.each([approvePaymentByOrderCode,failPaymentByOrderCode])('blocks direct simulation service in production before database work',async fn=>{
  vi.stubEnv('NODE_ENV','production');vi.stubEnv('SHOW_PAYMENT_SIMULATOR','true');
  await expect(fn('TEST')).rejects.toThrow('indisponível');expect(db.order.findUnique).not.toHaveBeenCalled();
 });
 it.each(['ASAAS','MERCADO_PAGO'])('never simulates real provider %s even in development',async provider=>{
  vi.stubEnv('NODE_ENV','development');vi.stubEnv('SHOW_PAYMENT_SIMULATOR','true');
  db.order.findUnique.mockResolvedValue({status:'PENDING_PAYMENT',payment:{provider}});
  await expect(approvePaymentByOrderCode('TEST')).rejects.toThrow('não permite');
  await expect(failPaymentByOrderCode('TEST')).rejects.toThrow('não permite');
  expect(db.payment.update).not.toHaveBeenCalled();
 });
 it('rejects an expired pending simulation before mutation',async()=>{
  vi.stubEnv('NODE_ENV','development');vi.stubEnv('SHOW_PAYMENT_SIMULATOR','true');
  db.order.findUnique.mockResolvedValue({status:'PENDING_PAYMENT',expiresAt:new Date(0),payment:{provider:'SIMULATED'}});
  await expect(approvePaymentByOrderCode('TEST')).rejects.toThrow('expirou');
  await expect(failPaymentByOrderCode('TEST')).rejects.toThrow('expirou');
  expect(db.payment.update).not.toHaveBeenCalled();
 });

});
