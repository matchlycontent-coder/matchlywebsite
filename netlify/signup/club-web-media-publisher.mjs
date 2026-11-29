// Server only. Existing Matchly Cloudinary account, with no client secrets or
// user-supplied paths. Call after recorded terms acceptance, before checkout.
const cloud='ds82thcrx'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const formats={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}
const kinds=new Set(['sponsor_logo','match_photo'])
const hex=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('')
export function createMatchlyMediaPublisher({storage,bucket,rpc,key,secret,fetchImpl=fetch,now=Date.now}){
 if(bucket!=='matchly-signup-private'||typeof key!=='string'||!key||typeof secret!=='string'||!secret)
  throw Error('matchly_media_publisher_not_configured')
 const files=storage.from(bucket)
 return async ({applicationId,assetId,kind})=>{
  if(!uuid.test(applicationId??'')||!uuid.test(assetId??'')||!kinds.has(kind))return false
  const scope={p_application:applicationId,p_asset:assetId,p_kind:kind}
  const asset=await rpc('matchly_read_owned_web_upload',scope)
  if(!asset)return false
  const id='matchly_web_signup/'+applicationId+'/'+assetId
  const expected=new RegExp('^https://res[.]cloudinary[.]com/'+cloud+'/image/upload/v[0-9]+/'+id+'[.](jpe?g|png|webp)$')
  if(expected.test(asset.url??''))return true
  const format=formats[asset.mime]
  if(!format||!Number.isSafeInteger(asset.bytes)||asset.bytes<32||asset.bytes>4000000)return false
  const {data,error}=await files.download([applicationId,kind,assetId+'.'+format].join('/'))
  if(error||data?.size!==asset.bytes)return false
  const form=new FormData(), timestamp=String(Math.floor(now()/1000))
  const params={overwrite:'false',public_id:id,timestamp}
  for(const [k,v] of Object.entries(params))form.append(k,v)
  form.append('signature',await hex(Object.entries(params).map(([k,v])=>k+'='+v).join('&')+secret))
  form.append('api_key',key);form.append('file',data,assetId+'.'+format)
  const got=await fetchImpl('https://api.cloudinary.com/v1_1/'+cloud+'/image/upload',{
   method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(12000)
  })
  if(!got.ok)return false
  const result=await got.json()
  if(result.resource_type!=='image'||result.type!=='upload'||result.public_id!==id||
   !expected.test(result.secure_url??'')||!Number.isSafeInteger(result.width)||!Number.isSafeInteger(result.height)||
   result.width<1||result.height<1||result.width*result.height>36000000)return false
  return await rpc('matchly_confirm_web_media_publication',{...scope,p_url:result.secure_url})===true
 }
}
