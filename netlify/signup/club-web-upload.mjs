const path='/api/aanmelden/bestand'
const uploadLimit=4_000_000
const uuid=/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i
const kinds=new Set(['sponsor_logo','match_photo'])
const formats={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}
const fileType=(b,f)=>{
 const is=(at,bytes)=>bytes.every((v,i)=>b[at+i]===v)
 if(b.length<32)return false
 if(f==='png')return is(0,[137,80,78,71,13,10,26,10])&&is(12,[73,72,68,82])
 if(f==='jpg')return is(0,[255,216,255])&&is(b.length-2,[255,217])
 return f==='webp'&&is(0,[82,73,70,70])&&is(8,[87,69,66,80])&&is(12,[86,80,56])&&
   new DataView(b.buffer,b.byteOffset,8).getUint32(4,true)===b.length-8
}
async function bounded(req){
 const stream=req.body?.getReader()
 if(!stream)return null
 const data=[];let size=0,timer
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),7000)})
 try{
  for(;;){
   const chunk=await Promise.race([stream.read(),deadline])
   if(!chunk)return null
   if(chunk.done)break
   size+=chunk.value.byteLength
   if(size>uploadLimit)return null
   data.push(chunk.value)
  }
  return new Uint8Array(await new Blob(data).arrayBuffer())
 }finally{clearTimeout(timer);void stream.cancel().catch(()=>{})}
}
const answer=(status,kind,details={})=>Response.json({kind,...details},{status,headers:{'cache-control':'no-store'}})

export function createMatchlySignupAssets({storage,bucket,rpc}){
 // Use the existing Supabase Storage provider, in a release-verified private
 // bucket. Never use a browser-provided bucket, path, extension or public URL.
 if(!/^matchly-signup-private(?:-test)?$/.test(bucket??'')||typeof storage?.from!=='function')
  throw Error('private_signup_storage_required')
 const files=storage.from(bucket)
 return {
  ownedBy:({assetId,applicationId,kind})=>rpc('matchly_owns_web_form_asset',{
   p_asset:assetId,p_application:applicationId,p_kind:kind
  }),
  async store({assetId,applicationId,kind,mime,bytes}){
   const args={p_application:applicationId,p_asset:assetId}
   if(await rpc('matchly_reserve_web_form_asset',{...args,p_kind:kind,p_mime:mime,p_bytes:bytes.length})!==true)return false
   const key=[applicationId,kind,assetId+'.'+formats[mime]].join('/')
   const {data,error}=await files.upload(key,bytes,{contentType:mime,cacheControl:'0',upsert:false})
   if(error||data?.path!==key)return false
   return await rpc('matchly_finish_web_form_asset',{...args,p_ok:true})===true
  },
 }
}

export function createClubWebUpload({origin,readFormSession,assets}){
 return async req=>{
  const u=new URL(req.url)
  if(u.origin!==origin||u.pathname!==path||u.search||req.method!=='POST')return answer(404,'not_found')
  if(req.headers.get('origin')!==origin)return answer(403,'forbidden')
  const kind=req.headers.get('x-matchly-asset-kind'),mime=req.headers.get('content-type')
  if(!kinds.has(kind)||!Object.hasOwn(formats,mime))return answer(415,'invalid_edit')
  try{
   const session=await readFormSession(req),applicationId=session?.applicationId
   if(session?.source!=='verified_matt'||!uuid.test(applicationId??''))return answer(403,'review_required')
   const bytes=await bounded(req)
   if(!bytes||!fileType(bytes,formats[mime]))return answer(400,'invalid_edit')
   const assetId=crypto.randomUUID()
   return await assets.store({assetId,applicationId,kind,mime,bytes})===true?
    answer(201,'stored',{assetId}):answer(409,'upload_held')
  }catch{return answer(503,'registration_unavailable')}
 }
}

export async function uploadMatchlySignupAsset({file,kind},fetchImpl=fetch){
 if(file.size>uploadLimit||!kinds.has(kind)||!Object.hasOwn(formats,file.type))throw Error('invalid_edit')
 const res=await fetchImpl(path,{method:'POST',credentials:'same-origin',redirect:'error',
  headers:{'content-type':file.type,'x-matchly-asset-kind':kind},body:file})
 if(!res.ok)throw Error('upload_held')
 const data=await res.json()
 if(data?.kind!=='stored'||!uuid.test(data.assetId??''))throw Error('upload_held')
 return {assetId:data.assetId}
}
