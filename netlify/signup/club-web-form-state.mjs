// State works behind the product session cookie; browser-provided IDs are ignored.
const fields=new Set(['club','team','colors','venue','sponsors','program','photos','terms','offer'])
const output=(status,kind,body={})=>Response.json({kind,...body},{status,headers:{'cache-control':'no-store'}})
async function bounded(req){
 const io=req.body?.getReader()
 if(!io)return null
 const chunks=[];let n=0,timer
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1500)})
 try{
  for(;;){
   const p=await Promise.race([deadline,io.read()])
   if(!p)return null
   if(p.done)break
   n+=p.value.length
   if(n>384000)return null
   chunks.push(p.value)
  }
  const body=JSON.parse(await new Blob(chunks).text())
  return body&&!Array.isArray(body)&&Object.keys(body).length===3&&fields.has(body.field)&&
   Number.isSafeInteger(body.version)&&body.version>=0&&Object.hasOwn(body,'value')?body:null
 }catch{return null}
 finally{clearTimeout(timer);void io.cancel().catch(()=>{})}
}
export function createClubWebFormState({origin,readFormSession,rpc,formRules}){
 return async req=>{
  const u=new URL(req.url),save=u.pathname==='/api/aanmelden/opslaan'
  if(u.origin!==origin||u.search||(!save&&u.pathname!=='/api/aanmelden/status')||
     req.method!==(save?'POST':'GET'))return output(404,'not_found')
  if(save&&(req.headers.get('origin')!==origin||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??'')))
   return output(403,'forbidden')
  try{
   const s=await readFormSession(req)
   if(s?.source!=='verified_matt'||typeof s.applicationId!=='string')return output(403,'review_required')
   const d=await rpc('matchly_read_web_form_draft',{p_application:s.applicationId})
   if(!d||!Number.isSafeInteger(d.version))return output(403,'review_required')
   if(!save)return output(200,'draft',{draft:formRules.present(d)})
   const input=await bounded(req)
   if(!input)return output(400,'invalid_edit')
   if(input.version!==d.version)return output(409,'refresh_draft')
   // The actual website supplies its existing typed section validators.
   // Never persist the client-supplied value without that normalization.
   const next=await formRules.apply({session:s,draft:d,field:input.field,value:input.value})
   if(!next?.approvedState||typeof next.approvedState!=='object'||Array.isArray(next.approvedState))
    return output(400,'invalid_edit')
   const saved=await rpc('matchly_save_web_form_draft',{
    p_application:s.applicationId,p_version:d.version,p_state:next.approvedState
   })
   return saved?output(200,'draft',{draft:formRules.present(saved)}):output(409,'refresh_draft')
  }catch{return output(503,'registration_unavailable')}
 }
}
