// Concrete server rules for the existing steps, no pilot identities or quotes.
// An uploaded photo/logo is referenced by a server-issued owned asset ID;
// arbitrary URLs, inline image contents, and unknown fields are not accepted.
const hex=/^#[a-f0-9]{6}$/i
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-4[0-9a-f]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const email=/^[^\s@]+@[^\s@]+\.[^\s@]+$/
const limited=(s,l)=>typeof s==='string'&&s.trim().length>0&&s.trim().length<=l&&!/[\x00-\x1f\x7f]/.test(s)?s.trim():null
const list=(value,max)=>Array.isArray(value?.items)&&value.items.length<=max?value.items:null
const stages=['club','team','colors','venue','sponsors','program','photos','terms','offer']
const binary=new TextEncoder()
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',binary.encode(v))),b=>b.toString(16).padStart(2,'0')).join('')
const simple=(o,n)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===n
const iso=s=>{
 if(typeof s!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(s))return false
 const t=new Date(s+'T00:00:00Z')
 return Number.isFinite(t.getTime())&&t.toISOString().slice(0,10)===s
}
const mail=s=>limited(s,254)&&email.test(s.trim())&&!s.toLowerCase().trim().endsWith('@example.invalid')?s.trim().toLowerCase():null
async function ownAsset(v,applicationId,assetStore,kind){
 return typeof v==='string'&&id.test(v)&&await assetStore.ownedBy({assetId:v,applicationId,kind})===true?v:null
}
export function createCommercialFormServices({rpc,termsVersion,offerStore,assetStore,publishMedia}){
 if(!limited(termsVersion,40)||typeof offerStore?.resolveQuote!=='function'||typeof assetStore?.ownedBy!=='function')
  throw Error('form_services_not_configured')
 const normalize=async ({session,field,value})=>{
  if(field==='club'||field==='team')return limited(value,100)
  if(field==='colors')return simple(value,2)&&hex.test(value.primary??'')&&hex.test(value.secondary??'')?
   {primary:value.primary.toUpperCase(),secondary:value.secondary.toUpperCase()}:null
  if(field==='venue'){
   const addressLine=limited(value?.addressLine,160),postcode=limited(value?.postcode,16),
    city=limited(value?.city,100),venueName=limited(value?.venueName,140)
   return simple(value,5)&&addressLine?.length>=3&&postcode?.length>=4&&city?.length>=2&&['name','address'].includes(value.display)&&
    (value.display!=='name'||venueName)?{addressLine,postcode,city,venueName:venueName??'',display:value.display}:null
  }
  if(field==='sponsors'){
   const input=list(value,20);if(!input)return null
   const names=new Set(), items=[];let mains=0
   for(const x of input){
    const name=limited(x?.name,100)
    if(!name||names.has(name.toLowerCase())||!['main','rotating','club'].includes(x?.role))return null
    if(x.role==='main'&&++mains>2)return null
    const logo=x.logoAssetId?await ownAsset(x.logoAssetId,session.applicationId,assetStore,'sponsor_logo'):null
    if(x.logoAssetId&&!logo)return null
    names.add(name.toLowerCase());items.push({name,role:x.role,...(logo?{logoAssetId:logo}:{})})
   }
   return items
  }
  if(field==='program'){
   const input=list(value,80);if(!input)return null
   const seen=new Set(), items=[]
   for(const x of input){
    const opponent=limited(x?.opponent,100), k=JSON.stringify([opponent?.toLowerCase(),x?.type,x?.side])
    if(!opponent||!iso(x.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time??'')||
       !['home','away'].includes(x.side)||!['competition','cup','friendly'].includes(x.type)||seen.has(k))return null
    seen.add(k);items.push({opponent,date:x.date,time:x.time,side:x.side,type:x.type})
   }
   return items
  }
  if(field==='photos'){
   const input=list(value,12);if(!input)return null
   const found=new Set()
   for(const item of input){
    const foundId=await ownAsset(item?.assetId,session.applicationId,assetStore,'match_photo')
    if(!foundId||found.has(foundId))return null
    found.add(foundId)
   }
   return [...found].map(assetId=>({assetId}))
  }
  if(field==='terms'){
   const confirmed=mail(value?.email)
   return simple(value,3)&&confirmed&&confirmed===mail(value.confirmEmail)&&value.accepted===true?
    {confirmedEmail:confirmed,accepted:true,version:termsVersion}:null
  }
  if(field==='offer'){
   if(!limited(value?.id,80)||!['monthly','seasonal','promo_free'].includes(value?.cycle)||
      (value.cycle==='promo_free'&&!limited(value.code,80)))return null
   const o=await offerStore.resolveQuote({applicationId:session.applicationId,planId:value.id,cycle:value.cycle,
    ...(value.cycle==='promo_free'?{requestedCode:value.code}:{})})
   return o?.id===value.id&&o.cycle===value.cycle&&o.currency==='EUR'&&Number.isSafeInteger(o.cents)&&o.cents>=0?
    {id:o.id,cycle:o.cycle,currency:o.currency,cents:o.cents,...(o.promoApprovalId?{promoApprovalId:o.promoApprovalId}:{})}:null
  }
  return null
 }
 return {
  formRules:{
   present:d=>({version:d.version,state:Object.fromEntries(stages.filter(k=>Object.hasOwn(d.state,k)).map(k=>[k,d.state[k]]))}),
   async apply({session,draft,field,value}){
    const normalized=await normalize({session,field,value})
    return normalized===null?null:{approvedState:{...draft.state,[field]:normalized}}
   },
  },
  reviewStore:{async approve({applicationId,expectedVersion}){
   const d=await rpc('matchly_read_web_form_draft',{p_application:applicationId})
   if(d?.version!==expectedVersion||!stages.every(k=>Object.hasOwn(d.state??{},k)))return null
   const {terms,offer,...data}=d.state
   if(terms?.version!==termsVersion||terms.accepted!==true||!mail(terms.confirmedEmail))return null
   const images=[
    ...(data.photos??[]).map(x=>({assetId:x.assetId,kind:'match_photo'})),
    ...(data.sponsors??[]).filter(x=>x.logoAssetId).map(x=>({assetId:x.logoAssetId,kind:'sponsor_logo'})),
   ]
   for(const image of images){
    if(typeof publishMedia!=='function'||await publishMedia({applicationId,...image})!==true)return null
   }
   // Seal repeats the version comparison in SQL, under the same lock as save.
   return {scope:'commercial_signup',kind:'approved',applicationId,version:d.version,
    digest:await sha(JSON.stringify({applicationId,version:d.version,state:d.state})),terms,offer,data}
  }},
 }
}
