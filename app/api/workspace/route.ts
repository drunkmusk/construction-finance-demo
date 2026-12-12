import { actor, snapshot, mutate, errorResponse, originCheck, rateLimit, jsonBody } from '../../server';
export const dynamic='force-dynamic';
export async function GET(){try{return Response.json(await snapshot(await actor()),{headers:{'Cache-Control':'no-store'}});}catch(e){return errorResponse(e);}}
export async function POST(req:Request){try{originCheck(req);rateLimit(req,'write',60,60);const a=await actor(),b=await jsonBody(req,250000);return Response.json(await mutate(a,b),{headers:{'Cache-Control':'no-store'}});}catch(e){return errorResponse(e);}}
