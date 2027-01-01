import {beforeEach,it,expect,vi} from 'vitest';
const s=vi.hoisted(()=>({limit:vi.fn(),find:vi.fn(),session:vi.fn(),resetRequest:vi.fn(),reset:vi.fn(),compare:vi.fn()}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-forwarded-for':'192.0.2.7'})}));
vi.mock('next/navigation',()=>({redirect:(p:string)=>{throw new Error(`REDIRECT:${p}`)}}));
vi.mock('bcryptjs',()=>({default:{compare:s.compare}}));
vi.mock('@/features/security/distributed-rate-limit',()=>({assertDistributedRateLimit:s.limit}));
vi.mock('@/features/organizations/organization.service',()=>({getCurrentOrganizationContext:async()=>({organization:{id:'org-a'},isAdminHost:true,isPlatformHost:false})}));
vi.mock('@/features/auth/auth.service',()=>({findActiveAdminByEmail:s.find,createAdminSession:s.session,clearAdminSession:vi.fn(),getAdminLandingPath:()=>'/admin',requireAdmin:vi.fn()}));
vi.mock('@/features/auth/password.service',()=>({requestAdminPasswordReset:s.resetRequest,resetAdminPassword:s.reset,changeAdminPassword:vi.fn()}));
vi.mock('@/features/audit/audit.service',()=>({createAuditLog:vi.fn()}));
import {loginAction,requestPasswordResetAction,resetPasswordAction} from '@/features/auth/auth.actions';
beforeEach(()=>{vi.clearAllMocks();s.limit.mockResolvedValue(undefined);s.find.mockResolvedValue({id:'a',passwordHash:'fixture'});s.compare.mockResolvedValue(true);});
function form(values:Record<string,string>){const f=new FormData();Object.entries(values).forEach(([k,v])=>f.set(k,v));return f;}
it('preserves a legitimate scoped login and creates its session',async()=>{
 await expect(loginAction(form({email:'Buyer@Example.Invalid',password:'fixture-pass'}))).rejects.toThrow('REDIRECT:/');
 expect(s.limit).toHaveBeenCalledTimes(2);expect(s.find).toHaveBeenCalledWith('buyer@example.invalid','org-a');expect(s.session).toHaveBeenCalledTimes(1);
});
it('rejects repeated login before account query and password comparison',async()=>{
 s.limit.mockRejectedValue(new Error('limited'));
 await expect(loginAction(form({email:'buyer@example.invalid',password:'fixture-pass'}))).rejects.toThrow('REDIRECT:/login?error=limited');
 expect(s.find).not.toHaveBeenCalled();expect(s.compare).not.toHaveBeenCalled();expect(s.session).not.toHaveBeenCalled();
});
it('does not send reset email or reset a credential when the shared limiter fails',async()=>{
 s.limit.mockRejectedValue(new Error('unavailable'));
 await expect(requestPasswordResetAction(form({email:'buyer@example.invalid'}))).rejects.toThrow('REDIRECT:/login/forgot?sent=1');
 await expect(resetPasswordAction(form({token:'a'.repeat(32),newPassword:'fixture-pass',confirmPassword:'fixture-pass'}))).rejects.toThrow('?error=invalid');
 expect(s.resetRequest).not.toHaveBeenCalled();expect(s.reset).not.toHaveBeenCalled();
});
