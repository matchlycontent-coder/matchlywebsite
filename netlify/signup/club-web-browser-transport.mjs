// Browser transport for commercial signup. No pilot APIs or local storage.
const prefix='/api/aanmelden/'
const fields=new Set(['club','team','colors','venue','sponsors','program','photos','terms','offer'])
const versionValid=n=>Number.isSafeInteger(n)&&n>=0
const allowedErrors=new Set(['invalid_link','not_found','review_required','invalid_edit','refresh_draft',
 'review_price_changed','registration_held','checkout_held','promo_requires_review','forbidden'])
const unavailable=()=>Error('registration_unavailable')

export function createClubWebBrowserTransport({location=window.location,history=window.history,fetchImpl=fetch}={}){
 async function request(action,payload){
  const get=payload===undefined
  let response,body
  try{
   response=await fetchImpl(prefix+action,{method:get?'GET':'POST',credentials:'same-origin',redirect:'error',
    cache:'no-store',...(get?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(payload)})})
   if(/^application\/json(?:;|$)/i.test(response.headers.get('content-type')??''))body=await response.json()
  }catch{throw unavailable()}
  if(!response.ok||typeof body?.kind!=='string')
   throw allowedErrors.has(body?.kind)?Error(body.kind):unavailable()
  return body
 }
 function draftOf(body){
  const draft=body?.draft
  if(body?.kind!=='draft'||!versionValid(draft?.version)||!draft.state||
    typeof draft.state!=='object'||Array.isArray(draft.state))throw unavailable()
  return draft
 }
 return {
  async openFromMatt(){
   const token=location.hash.slice(1)
   if(!location.hash)return false
   history.replaceState(null,'',location.pathname)
   if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('invalid_link')
   if((await request('open',{token})).kind!=='opened')throw unavailable()
   return true
  },
  async loadDraft(){
   return draftOf(await request('status'))
  },
  async saveSection({version,field,value}){
   if(!versionValid(version)||!fields.has(field)||value===undefined)throw Error('invalid_edit')
   const saved=draftOf(await request('opslaan',{version,field,value}))
   if(saved.version!==version+1)throw Error('refresh_draft')
   return saved
  },
  async approveAndCheckout(version){
   if(!versionValid(version))throw Error('review_required')
   const approval=await request('beoordelen',{version})
   if(approval.kind!=='approved'||!/^[a-f0-9]{64}$/.test(approval.reviewDigest??''))throw Error('review_required')
   const out=await request('afronden',{reviewDigest:approval.reviewDigest})
   if(out.kind==='promo_activated')return {kind:out.kind}
   if(out.kind!=='checkout_ready'||typeof out.href!=='string')throw unavailable()
   let url
   try{url=new URL(out.href)}catch{throw unavailable()}
   if(url.origin!=='https://www.mollie.com'||url.username||url.password||!url.pathname.startsWith('/checkout/'))
    throw unavailable()
   return {kind:out.kind,href:url.href}
  },
 }
}

export const sections=Object.freeze(['club','team','colors','venue','sponsors','program','photos','terms','offer'])
const firstMissing=state=>sections.find(k=>!Object.hasOwn(state,k))??'summary'

// Bind the existing step UI through a small host interface. The host owns DOM,
// club lookup, catalogue and verified uploads; it supplies only section values.
// The latest server snapshot drives review, never the inputs from another tab.
export function createClubFormController({transport,show,onCheckout}){
 let draft,step,busy=false
 const display=()=>show({step,draft:structuredClone(draft)})
 const locked=async action=>{
  if(busy)throw Error('request_pending')
  busy=true
  try{return await action()}finally{busy=false}
 }
 return {
  start:()=>locked(async()=>{
   try{await transport.openFromMatt()}catch(e){if(e.message!=='not_found')throw e}
   // A previously consumed link can still open on the original device with a
   // valid cookie. Status is the only authority for whether access is granted.
   draft=await transport.loadDraft()
   step=firstMissing(draft.state);display()
  }),
  go(field){
   if(busy||!draft||!sections.includes(field))return false
   if(!Object.hasOwn(draft.state,field)&&field!==firstMissing(draft.state))return false
   step=field;display();return true
  },
  save:(field,value)=>locked(async()=>{
   if(!draft||field!==step||!sections.includes(field))throw Error('invalid_edit')
   try{draft=await transport.saveSection({version:draft.version,field,value})}
   catch(e){
    if(e.message==='refresh_draft'){
     draft=await transport.loadDraft()
     step=firstMissing(draft.state);display()
     // Do not automatically replay an older edit or advance the customer.
    }
    throw e
   }
   step=firstMissing(draft.state);display()
  }),
  checkout:()=>locked(async()=>{
   if(!draft||step!=='summary'||firstMissing(draft.state)!=='summary')throw Error('review_required')
   const out=await transport.approveAndCheckout(draft.version)
   onCheckout(out)
   return out.kind
  }),
 }
}

export function mountCommercialEditor({view,transport=createClubWebBrowserTransport(),location=window.location}){
 const controller=createClubFormController({transport,show:state=>view.render(state),onCheckout:result=>{
  if(result.kind==='checkout_ready')location.assign(result.href)
  else view.showActivation()
 }})
 view.bind({edit:field=>controller.go(field),save:(field,value)=>controller.save(field,value),
  checkout:()=>controller.checkout()})
 return controller.start()
}
