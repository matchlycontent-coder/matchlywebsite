const digest = /^[0-9a-f]{64}$/
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const held = {kind: 'checkout_held'}

export function callExistingSamFromWebsite({projectUrl,serviceKey,fetchImpl=fetch}){
 if(projectUrl!=='https://qoemlqlhnrzvyujyehnc.supabase.co'||typeof serviceKey!=='string'||!serviceKey.trim())
  throw Error('existing_sam_unavailable')
 return async ({applicationId,reviewDigest})=>{
  if(!uuid.test(applicationId??'')||!digest.test(reviewDigest??''))return held
  const req=await fetchImpl(projectUrl+'/functions/v1/sam-onboarding',{method:'POST',redirect:'error',
   headers:{authorization:'Bearer '+serviceKey,'content-type':'application/json'},
   signal:AbortSignal.timeout(16000),
   body:JSON.stringify({source:'reviewed_web_form',applicationId,reviewDigest})})
  if(!req.ok)return held
  const body=await req.json()
  if(body?.kind==='use_existing_promo'||body?.kind==='review_price_changed')return {kind:body.kind}
  if(body?.kind!=='checkout_ready')return held
  try{
   const url=new URL(body.href)
   if(url.origin!=='https://www.mollie.com'||!url.pathname.startsWith('/checkout/')||url.username||url.password)return held
   return {kind:'checkout_ready',href:url.href}
  }catch{return held}
 }
}
