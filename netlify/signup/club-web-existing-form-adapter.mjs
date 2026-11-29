// Connect the existing full-form renderer and its server-side draft store to
// the new commercial review endpoint. The owner pilot is never a data source.
const str=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.trim().length<=max?s.trim():null
const hex=/^#[0-9a-f]{6}$/i
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[a-f0-9]{12}$/
const sha=/^[a-f0-9]{64}$/
const offerValid=o=>o&&o.currency==='EUR'&&str(o.id,80)&&
 ['monthly','seasonal','promo_free'].includes(o.cycle)&&Number.isSafeInteger(o.cents)&&o.cents>=0&&o.cents<=1e7
const locked=data=>({status:'completed_locked',data})

export function createExistingClubFormAdapter({renderer,reviewStore,offerStore,channelRouter}){
 if(typeof renderer?.signup!=='function'||typeof renderer?.paymentReturn!=='function'||
    typeof reviewStore?.approve!=='function'||typeof offerStore?.resolve!=='function'||
    typeof channelRouter?.isExclusive!=='function')throw Error('existing_signup_dependencies_required')
 return {
  renderSignupPage:req=>renderer.signup(req),
  renderPaymentReturn:req=>renderer.paymentReturn(req),
  async approveLatestVersion({session,version}){
   if(session?.source!=='verified_matt'||!uid.test(session.applicationId??'')||
      !Number.isSafeInteger(version)||version<0)return null
   const id=session.applicationId
   if(await channelRouter.isExclusive(id)!==true)return null
   // Existing store must atomically authorize the application, expected version
   // and review; never use the review body or offer supplied by the browser here.
   const a=await reviewStore.approve({applicationId:id,expectedVersion:version})
   if(a?.scope!=='commercial_signup'||a?.kind!=='approved'||a.applicationId!==id||a.version!==version||
      !sha.test(a.digest??'')||a.terms?.accepted!==true||!str(a.terms.version,40)||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.terms.confirmedEmail??'')||
      (a.terms.confirmedEmail??'').toLowerCase().endsWith('@example.invalid')||!str(a.terms.confirmedEmail,254))return null
   const d=a.data,venue=d?.venue
   if(!str(d?.club,100)||!str(d.team,100)||!hex.test(d.colors?.primary??'')||!hex.test(d.colors?.secondary??'')||
      !str(venue?.addressLine,160)||!str(venue?.city,100)||!str(venue?.postcode,16)||
      !['address','name'].includes(venue?.display)||(venue.display==='name'&&!str(venue.venueName,140))||
      !['sponsors','program','photos'].every(k=>Array.isArray(d[k])))return null
   const o=await offerStore.resolve({applicationId:id,reviewDigest:a.digest,planId:a.offer?.id,cycle:a.offer?.cycle})
   if(!offerValid(o)||o.id!==a.offer?.id||o.cycle!==a.offer?.cycle||o.cents!==a.offer?.cents||
      o.promoApprovalId!==a.offer?.promoApprovalId||
      (o.cycle==='promo_free'?o.cents!==0||!uid.test(o.promoApprovalId??''):o.cents<=0||!!o.promoApprovalId))return null
   // Check again before sealing. A legacy route claiming the chat during the
   // read must not silently hand it to commercial signup.
   if(await channelRouter.isExclusive(id)!==true)return null
   const projection={club:d.club,team:d.team,email:a.terms.confirmedEmail,colors:d.colors,
    planId:o.id,cycle:o.cycle,amountCents:o.cents,promotion:o.cycle==='promo_free'?'promo_free':'none',
    ...(o.cycle==='promo_free'?{promoApprovalId:o.promoApprovalId}:{}),
    rooms:{club:locked({name:d.club,colors:d.colors}),team:locked({name:d.team}),
     locatie:locked(venue),sponsors:locked({items:d.sponsors}),programma:locked({items:d.program}),
     fotos:locked({items:d.photos}),samenvatting:locked({reviewDigest:a.digest})}}
   return {kind:'verified_full_review',channelExclusive:true,applicationId:id,version,digest:a.digest,
    termsVersion:a.terms.version,projection}
  },
 }
}
