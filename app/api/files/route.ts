import { actor, project, bucket, db, str, event, onlyOwner, errorResponse, originCheck, storeFile, locked, jsonBody, rateLimit, ApiError } from '../../server';
import type { RecordRow } from '../../domain';
export const dynamic='force-dynamic';
export async function POST(req:Request){try{
  originCheck(req);const a=await actor();if(locked())throw new ApiError('DEMO_LOCKED',403);rateLimit(req,'upload',20,60);if(Number(req.headers.get('content-length')||0)>11*1024*1024)throw new ApiError('FILE_TOO_LARGE');
  return Response.json(await storeFile(a,await req.formData()));
}catch(e){return errorResponse(e);}}
export async function GET(req:Request){try{
  const a=await actor(),id=new URL(req.url).searchParams.get('id'),d=await db().prepare('SELECT * FROM documents WHERE id=?').bind(str(id)).first<RecordRow>();if(!d)throw new ApiError('NOT_FOUND',404);await project(a,d.project_id);if(a.role!=='c_level'&&d.created_by!==a.id)throw new ApiError('ACCESS_DENIED',403);
  const file=await bucket().get(d.object_key);if(!file)throw new ApiError('NOT_FOUND',404);
  const image=['image/jpeg','image/png','image/webp'].includes(d.mime),download=new URL(req.url).searchParams.has('download');
  return new Response(file,{headers:{'Content-Type':d.mime,'Content-Disposition':`${image&&!download?'inline':'attachment'}; filename="document"; filename*=UTF-8''${encodeURIComponent(d.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}});
}catch(e){return errorResponse(e);}}
export async function DELETE(req:Request){try{
  originCheck(req);const a=await actor();onlyOwner(a);if(locked())throw new ApiError('DEMO_LOCKED',403);const {id}=await jsonBody(req,1000),d=await db().prepare('SELECT * FROM documents WHERE id=?').bind(str(id)).first<RecordRow>();if(!d)throw new ApiError('NOT_FOUND',404);await project(a,d.project_id);
  await db().batch([db().prepare('DELETE FROM documents WHERE id=?').bind(d.id),event(a,d.project_id,d.id,'file_deleted',{name:d.name})]);await bucket().delete(d.object_key);return Response.json({ok:true});
}catch(e){return errorResponse(e);}}
