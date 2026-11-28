// The public site owns these paths, not the existing /aanmelden package page.
// The bridge credentials and choice of backend remain server-only.
export const config = {path:['/club-aanmelden','/club-aanmelden/*','/api/aanmelden/*']}

const modules=['browser','page','editors','discovery','upload','programme','pdf-core','pdf-worker'].map(n=>'/club-aanmelden/ui/'+n+'.mjs')
const get = new Set([...modules,'/club-aanmelden','/club-aanmelden/betaling','/club-aanmelden/form.mjs','/club-aanmelden/form.css','/api/aanmelden/status','/api/aanmelden/catalogus'])
const post = new Set(['/api/aanmelden/open','/api/aanmelden/bestand','/api/aanmelden/clubzoeken','/api/aanmelden/opslaan','/api/aanmelden/beoordelen','/api/aanmelden/afronden'])
const security = {'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',
 'x-robots-tag':'noindex, nofollow'}
const localResponse=(status,message)=>new Response(message,{status,headers:{...security,'content-type':'text/plain; charset=utf-8'}})
const ticket='__Host-matchly-club-signup'
const sessionRx=/^[A-Za-z0-9_-]{43}$/

async function limitedBody(req,limit=384000,type='application/json'){
 const reader=req.body?.getReader()
 if(!reader)return null
 const chunks=[];let n=0,timer
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),limit>384000?7500:1500)})
 try{
  for(;;){
   const p=await Promise.race([deadline,reader.read()])
   if(!p)return null
   if(p.done)break
   n+=p.value.length
   if(n>limit)return null
   chunks.push(p.value)
  }
  return new Blob(chunks,{type})
 }finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}

export function createSignupWebsiteBridge({getEnv,fetchImpl=fetch}){
 return async (req,context)=>{
  const source=new URL(req.url), path=source.pathname
  if(!get.has(path)&&!post.has(path))return context.next()
  if(getEnv('MATCHLY_CLUB_SIGNUP_ENABLED')!=='true')return context.next()
  if(source.origin!=='https://matchlyapp.nl'||source.search||
   req.method!==(get.has(path)?'GET':'POST'))return localResponse(404,'Niet gevonden.')
  const ref=getEnv('MATCHLY_CLUB_SIGNUP_PROJECT_REF'), secret=getEnv('MATCHLY_CLUB_SIGNUP_WEBSITE_BRIDGE')
  const host=getEnv('MATCHLY_CLUB_SIGNUP_HOST')
  const useNetlify=host==='netlify'
  if((host&&host!=='netlify'&&host!=='supabase')||
   (!useNetlify&&!/^[a-z0-9]{20}$/.test(ref??''))||!/^[A-Za-z0-9_-]{43,128}$/.test(secret??''))
    return localResponse(503,'Aanmelden via deze link is tijdelijk niet beschikbaar. Ga terug naar Matt.')
  const h=new Headers({'x-matchly-website-bridge':secret,'x-matchly-canonical-origin':source.origin})
  const eligible=(req.headers.get('cookie')??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(ticket+'='))
  if(eligible.length===1&&sessionRx.test(eligible[0].slice(ticket.length+1)))h.set('cookie',eligible[0])
  try{
   let body
   if(post.has(path)){
    if(req.headers.get('origin')!==source.origin)return localResponse(403,'Niet toegestaan.')
    const isAsset=path==='/api/aanmelden/bestand', type=req.headers.get('content-type')??''
    if(isAsset){
     if(!h.has('cookie'))return localResponse(403,'Niet toegestaan.')
     const kind=req.headers.get('x-matchly-asset-kind')
     if(!['sponsor_logo','match_photo'].includes(kind)||!['image/png','image/jpeg','image/webp'].includes(type))
      return localResponse(415,'Dit bestandstype is niet toegestaan.')
     h.set('x-matchly-asset-kind',kind)
    }else if(!/^application\/json(?:\s*;|$)/i.test(type))return localResponse(403,'Niet toegestaan.')
    body=await limitedBody(req,isAsset?4000000:384000,isAsset?type:'application/json')
    if(!body)return localResponse(413,'De gegevens zijn te groot.')
    h.set('content-type',isAsset?type:'application/json');h.set('origin',source.origin)
   }
   const target=useNetlify?'https://matchlyapp.nl/.netlify/functions/matchly-club-web-entry'+path:
    'https://'+ref+'.supabase.co/functions/v1/matchly-club-web-entry'+path
   const upstream=await fetchImpl(target,{
    method:req.method,headers:h,body,redirect:'manual',signal:AbortSignal.timeout(18000)
   })
   // No redirects, raw provider diagnostics or responses from unrelated gateways.
   if(upstream.status>=300&&upstream.status<400||upstream.status>=500||
      upstream.headers.get('x-matchly-club-signup')!=='v1')
    return localResponse(503,'Aanmelden via deze link is tijdelijk niet beschikbaar. Ga terug naar Matt.')
   const type=upstream.headers.get('content-type')??''
   const expected=path.endsWith('.mjs')?/^(text|application)\/javascript\b/i:path.endsWith('.css')?/^text\/css\b/i:
    path.startsWith('/api/')?/^application\/json\b/i:/^text\/html\b/i
   if(!expected.test(type))return localResponse(502,'Aanmelden is tijdelijk niet beschikbaar.')
   const out=new Headers({...security,'content-type':type})
   if(!path.startsWith('/api/'))out.set('content-security-policy',
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
   const cookie=upstream.headers.get('set-cookie')
   if(path==='/api/aanmelden/open'&&cookie?.startsWith(ticket+'=')){
    const opaque=cookie.slice(ticket.length+1).split(';')[0]
    if(sessionRx.test(opaque))out.set('set-cookie',ticket+'='+opaque+'; Path=/; Max-Age=7200; Secure; HttpOnly; SameSite=Strict')
   }
   return new Response(upstream.body,{status:upstream.status,headers:out})
  }catch{
   return localResponse(503,'Aanmelden via deze link is tijdelijk niet beschikbaar. Ga terug naar Matt.')
  }
 }
}

export default createSignupWebsiteBridge({getEnv:name=>Netlify.env.get(name)})
