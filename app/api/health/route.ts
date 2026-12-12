import { ensureDemo, errorResponse } from '../../server';
export const dynamic='force-dynamic';
export async function GET(){try{await ensureDemo();return Response.json({ok:true});}catch(e){return errorResponse(e);}}
