// Mount alongside the existing form renderer and approval service. The HTTP
// paths are shared by the issued link, review button and checkout return.
const output=(status,kind,fields={})=>Response.json({kind,...fields},{status,headers:{'cache-control':'no-store'}})
async function readVersion(req){
 const reader=req.body?.getReader()
 if(!reader)return null
 const bytes=new Uint8Array(80)
 let n=0,timer
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1000)})
 try{
  for(;;){
   const p=await Promise.race([deadline,reader.read()])
   if(!p)return null
   if(p.done)break
   if(n+p.value.length>bytes.length)return null
   bytes.set(p.value,n);n+=p.value.length
  }
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n)))
  return data&&Object.keys(data).length===1&&Number.isSafeInteger(data.version)&&data.version>=0?data.version:null
 }catch{return null}
 finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}

export function createClubCustomerSurface({origin,product,existingForm,enabled=false}){
 return async req=>{
  const url=new URL(req.url)
  if(!enabled||url.origin!==origin||url.search)return output(404,'not_found')
  if(req.method==='GET'&&url.pathname==='/aanmelden'){
   const res=await existingForm.renderSignupPage(req)
   const headers=new Headers(res.headers)
   headers.set('cache-control','no-store')
   headers.set('referrer-policy','no-referrer')
   return new Response(res.body,{status:res.status,headers})
  }
  if(req.method==='GET'&&url.pathname==='/aanmelden/betaling'){
   // Return page may check current progress only; it cannot mark a payment paid.
   return existingForm.renderPaymentReturn(req)
  }
  if(req.method==='POST'&&url.pathname==='/api/aanmelden/beoordelen'){
   if(req.headers.get('origin')!==origin||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))
    return output(403,'forbidden')
   const version=await readVersion(req)
   if(version===null)return output(400,'review_required')
   try{
    const session=await product.readFormSession(req)
    if(!session)return output(403,'review_required')
    const review=await existingForm.approveLatestVersion({session,version})
    if(review?.version!==version||review.applicationId!==session.applicationId||
       !await product.sealApprovedForm(req,review))return output(409,'review_required')
    return output(200,'approved',{reviewDigest:review.digest})
   }catch{return output(503,'registration_unavailable')}
  }
  return product.fetch(req)
 }
}
