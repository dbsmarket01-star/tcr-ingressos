import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {describe,it,expect,vi,beforeAll,afterAll} from 'vitest';
const state=vi.hoisted(()=>({db:null as any}));
function sql(parts:TemplateStringsArray,values:unknown[]) {return parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),'');}
vi.mock('@/lib/prisma',()=>({prisma:{
 $queryRaw:async(parts:TemplateStringsArray,...values:unknown[]) => (await state.db.query(sql(parts,values),values)).rows,
 $executeRaw:async(parts:TemplateStringsArray,...values:unknown[]) => (await state.db.query(sql(parts,values),values)).affectedRows
}}));
import {assertDistributedRateLimit} from '@/features/security/distributed-rate-limit';
beforeAll(async()=>{state.db=new PGlite();await state.db.exec(readFileSync('prisma/migrations/20270101120000_security_rate_limits/migration.sql','utf8'));});
afterAll(async()=>state.db.close());
describe('persistent rate limit SQL',()=>{
 it('grants exactly the threshold under concurrent calls',async()=>{
  const r=await Promise.allSettled(Array.from({length:12},()=>assertDistributedRateLimit('parallel',{limit:3,windowMs:60000})));
  expect(r.filter(x=>x.status==='fulfilled')).toHaveLength(3);
 });
 it('survives module restart and resets after expiry',async()=>{
  await assertDistributedRateLimit('restart',{limit:1,windowMs:60000});vi.resetModules();
  const fresh=await import('@/features/security/distributed-rate-limit');
  await expect(fresh.assertDistributedRateLimit('restart',{limit:1,windowMs:60000})).rejects.toThrow('Muitas');
  await state.db.exec(`UPDATE "SecurityRateLimit" SET "resetAt"=CURRENT_TIMESTAMP-INTERVAL '1 second'`);
  await expect(fresh.assertDistributedRateLimit('restart',{limit:1,windowMs:60000})).resolves.toBeUndefined();
 });
 it('separates scoped identities and stores no email or IP',async()=>{
  await assertDistributedRateLimit('org-a:person@example.invalid',{limit:1,windowMs:60000});
  await assertDistributedRateLimit('org-b:person@example.invalid',{limit:1,windowMs:60000});
  const rows=await state.db.query('SELECT "key" FROM "SecurityRateLimit"');
  expect(rows.rows.every((r:any)=>/^[a-f0-9]{64}$/.test(r.key))).toBe(true);
 });
});
