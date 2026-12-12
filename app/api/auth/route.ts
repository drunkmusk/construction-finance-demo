import { login, logout, errorResponse, originCheck, rateLimit, jsonBody, ApiError } from '../../server';
import demoAccounts from '../../demo-accounts.json';
export const dynamic='force-dynamic';
export async function GET() {
  return Response.json({demo: demoAccounts}, {headers: {'Cache-Control':'no-store'}});
}
export async function POST(req:Request){try{
  originCheck(req);const b=await jsonBody(req,5000);
  const secure=(req.headers.get('x-forwarded-proto')||new URL(req.url).protocol).startsWith('https'),cookie=(value:string,maxAge:number)=>`demo_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure?'; Secure':''}`;
  if(b.action==='login'){rateLimit(req,'login',30,300);const r=await login(b);return Response.json({ok:true},{headers:{'Cache-Control':'no-store','Set-Cookie':cookie(r.token,r.maxAge)}});}
  if(b.action==='logout'){await logout();return Response.json({ok:true},{headers:{'Cache-Control':'no-store','Set-Cookie':cookie('',0)}});}
  throw new ApiError('UNKNOWN_ACTION');
}catch(e){return errorResponse(e);}}
