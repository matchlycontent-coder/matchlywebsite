const cookie='__Host-matchly-club-signup'
const tokenPattern=/^[A-Za-z0-9_-]{43}$/
const encoder=new TextEncoder()
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
const digest=async value=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)))
const fresh=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
 .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const json=(s,kind,headers={})=>Response.json({kind},{status:s,headers:{...headers,'cache-control':'no-store'}})
const sessionToken=req=>{
 const values=(req.headers.get('cookie')??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookie+'='))
 return values.length===1?values[0].slice(cookie.length+1):null
}
async function readLink(req){
 const reader=req.body?.getReader()
 if(!reader)return null
 let size=0,timer
 const chunks=[]
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1000)})
 try{
  for(;;){
   const p=await Promise.race([reader.read(),deadline])
   if(!p)return null
   if(p.done)break
   size+=p.value.length
   if(size>128)return null
   chunks.push(p.value)
  }
  const raw=new Uint8Array(size);let offset=0
  for(const c of chunks){raw.set(c,offset);offset+=c.length}
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
  return data&&Object.keys(data).length===1&&tokenPattern.test(data.token??'')?data.token:null
 }catch{return null}
 finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}

// A distinct product-session entry point, not the owner pilot cookie or gateway.
export function createMattWebLink({origin,rpc,webEntryEnabled=false,requireVersionedReview=false}){
 const sessionDigest=async req=>{
  const t=sessionToken(req)
  return tokenPattern.test(t??'')?digest(t):null
 }
 return {
  // Called ONLY after verified provider intake and an exclusive web route decision.
  // Does not send on its own. Call the existing Matt sender once with the returned URL.
  async issue(verifiedEntry){
   if(!webEntryEnabled||verifiedEntry?.signatureVerified!==true||verifiedEntry?.routeDecision!=='new_club_web_exclusive'||
      !/^wamid\.[A-Za-z0-9_+=./-]{1,230}$/.test(verifiedEntry?.eventId??'')||
      !/^[1-9][0-9]{7,14}$/.test(verifiedEntry?.phone??''))return null
   const secret=fresh()
   const ok=await rpc('matchly_issue_web_matt_link',{p_event:verifiedEntry.eventId,p_phone:verifiedEntry.phone,p_digest:await digest(secret)})
   return ok===true?new URL('/aanmelden#'+secret,origin).href:null
  },
  async open(req){
   const u=new URL(req.url)
   if(!webEntryEnabled||u.origin!==origin||u.pathname!=='/api/aanmelden/open'||u.search||req.method!=='POST')
    return json(404,'not_found')
   if(req.headers.get('origin')!==origin||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))
    return json(403,'forbidden')
   const t=await readLink(req)
   if(!t)return json(400,'invalid_link')
   try{
    const session=fresh()
    const app=await rpc('matchly_open_web_matt_link',{p_link:await digest(t),p_session:await digest(session)})
    return app?json(200,'opened',{'set-cookie':cookie+'='+session+'; Path=/; Max-Age=7200; HttpOnly; Secure; SameSite=Strict'}):
     json(404,'not_found')
   }catch{return json(503,'registration_unavailable')}
  },
  // trustedReview is produced server-side by the full form approval code.
  async sealReviewedForm(req,trustedReview){
   const d=webEntryEnabled?await sessionDigest(req):null
   if(!d||trustedReview?.kind!=='verified_full_review'||trustedReview?.channelExclusive!==true||
      !/^[a-f0-9]{64}$/.test(trustedReview.digest??'')||!trustedReview.projection||!trustedReview.termsVersion)return false
   const base={p_session:d,p_review:trustedReview.digest,p_projection:trustedReview.projection,p_terms:trustedReview.termsVersion}
   if(requireVersionedReview){
    if(!Number.isSafeInteger(trustedReview.version)||trustedReview.version<0)return false
    return await rpc('matchly_seal_versioned_matt_web_review',{...base,p_version:trustedReview.version})===true
   }
   return await rpc('matchly_seal_matt_web_review',base)===true
  },
  async readFormSession(req){
   const d=webEntryEnabled?await sessionDigest(req):null
   return d?rpc('matchly_read_matt_web_form_session',{p_session:d}):null
  },
  async readApprovedSession(req){
   const d=webEntryEnabled?await sessionDigest(req):null
   return d?rpc('matchly_read_matt_web_review',{p_session:d}):null
  },
 }
}
