const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const digest=/^[a-f0-9]{64}$/
const response=(status,kind,fields={})=>Response.json({kind,...fields},{status,headers:{'cache-control':'no-store'}})
async function boundedJson(req){
 const reader=req.body?.getReader()
 if(!reader)return null
 const buf=new Uint8Array(256)
 let filled=0,timer
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1000)})
 try{
  for(;;){
   const part=await Promise.race([reader.read(),deadline])
   if(!part)return null
   if(part.done)break
   if(filled+part.value.length>buf.length)return null
   buf.set(part.value,filled); filled+=part.value.length
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,filled)))
 }catch{return null}
 finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}

// Mount on the actual web signup server, not on the owner-only proof.
// readApprovedSession must read the secure, verified session from server storage.
// billing must be the trusted existing Sam first-payment service; never use
// production billing to validate this handler in a Test environment.
export function createClubWebSubmit({serverOrigin,readApprovedSession,redeemExistingPromo,existingSamHandoff}){
 return async req=>{
  const u=new URL(req.url)
  if(req.method!=='POST'||u.origin!==serverOrigin||u.pathname!=='/api/aanmelden/afronden'||u.search)
   return response(404,'not_found')
  if(req.headers.get('origin')!==serverOrigin||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))
   return response(403,'forbidden')
  const body=await boundedJson(req)
  if(!body||Object.keys(body).length!==1||!digest.test(body.reviewDigest??''))return response(400,'review_required')
  try{
   const approved=await readApprovedSession(req)
   if(!uuid.test(approved?.applicationId??'')||approved.reviewDigest!==body.reviewDigest||
      approved.ownerVerified!==true||approved.kind!=='approved_club_signup')
    return response(403,'review_required')
   const input={applicationId:approved.applicationId,reviewDigest:approved.reviewDigest}
   const context=await existingSamHandoff(input)
   if(context?.kind==='use_existing_promo'){
    if(typeof redeemExistingPromo!=='function')return response(409,'promo_requires_review')
    // Existing promo redemption must persist its own verified activation first.
    const out=await redeemExistingPromo({applicationId:approved.applicationId,reviewDigest:approved.reviewDigest})
    return out?.kind==='promo_activated'?response(200,'promo_activated'):response(409,'promo_requires_review')
   }
   if(context?.kind==='review_price_changed')return response(409,'review_price_changed')
   return context?.kind==='checkout_ready'?response(200,'checkout_ready',{href:context.href}):response(409,'checkout_held')
  }catch{return response(503,'registration_unavailable')}
 }
}
