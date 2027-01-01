import {it,expect,vi,beforeEach} from 'vitest';
import {createHmac} from 'node:crypto';
const state=vi.hoisted(()=>({cookies:new Map<string,string>(),admin:null as any}));
vi.mock('next/headers',()=>({cookies:async()=>({get:(k:string)=>state.cookies.has(k)?{value:state.cookies.get(k)}:undefined,set:(k:string,v:string)=>state.cookies.set(k,v),delete:(k:string)=>state.cookies.delete(k)})}));
vi.mock('@/lib/prisma',()=>({prisma:{adminUser:{findFirst:async()=>state.admin}}}));
import {createAdminSession,getCurrentAdmin} from '@/features/auth/auth.service';
beforeEach(()=>{state.cookies.clear();vi.stubEnv('AUTH_SECRET','synthetic-unit-test-secret');state.admin={id:'a',organizationId:'org-a',name:'Fixture',email:'fixture@example.invalid',role:'OWNER',accessAllEvents:true,allowedEventIds:[],passwordHash:'hash-v1',updatedAt:new Date(0)};});
it('revokes old session on credential change and accepts a new session',async()=>{
 await createAdminSession(state.admin);expect(await getCurrentAdmin()).toMatchObject({id:'a'});
 expect(await getCurrentAdmin()).not.toHaveProperty('passwordHash');
 state.admin.passwordHash='hash-v2';expect(await getCurrentAdmin()).toBeNull();
 await createAdminSession(state.admin);expect(await getCurrentAdmin()).toMatchObject({id:'a'});
});
it('preserves unchanged legacy sessions but revokes them after a user record update',async()=>{
 const encoded=Buffer.from(JSON.stringify({sub:'a',email:state.admin.email,role:'OWNER',exp:Math.floor(Date.now()/1000)+28800})).toString('base64url');
 const signature=createHmac('sha256','synthetic-unit-test-secret').update(encoded).digest('base64url');
 state.cookies.set('ingresaas_admin_session',`${encoded}.${signature}`);
 expect(await getCurrentAdmin()).toMatchObject({id:'a'});
 state.admin.updatedAt=new Date();expect(await getCurrentAdmin()).toBeNull();
});
it('still rejects disabled or removed accounts',async()=>{await createAdminSession(state.admin);state.admin=null;expect(await getCurrentAdmin()).toBeNull();});
