// Server-only companion to the website bridge. Only this separate function
// serves the new signup. It does not replace the shared Matt or Mollie webhook.
import { timingSafeEqual } from 'node:crypto'
const prefix='/internal/club-aanmelden'
const secret=/^[A-Za-z0-9_-]{43,128}$/
const equal=(a,b)=>a.length===b.length && timingSafeEqual(Buffer.from(a,'latin1'),Buffer.from(b,'latin1'))
const close=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}})
const modules=new Set(['browser','page','editors','discovery','upload','programme','pdf-core','pdf-worker'].map(n=>'/club-aanmelden/ui/'+n+'.mjs'))
const allowed=new Set([...modules,'/club-aanmelden','/club-aanmelden/betaling','/club-aanmelden/form.mjs','/club-aanmelden/form.css',
 '/api/aanmelden/catalogus','/api/aanmelden/clubzoeken','/api/aanmelden/bestand','/api/aanmelden/status','/api/aanmelden/open','/api/aanmelden/opslaan','/api/aanmelden/beoordelen','/api/aanmelden/afronden'])
export function createNetlifyClubEntry({websiteOrigin,bridgeSecret,enabled=false,mount,
 formAssets,formState,discovery,upload}){
 const active = websiteOrigin === 'https://matchlyapp.nl' && enabled && secret.test(bridgeSecret ?? '')
 return async req=>{
  const u=new URL(req.url)
  const route=u.pathname.startsWith(prefix+'/')?u.pathname.slice(prefix.length):null
  const sent=req.headers.get('x-matchly-website-bridge')??''
  if(!active||u.origin!==websiteOrigin||u.search||!allowed.has(route)||
     req.headers.get('x-matchly-canonical-origin')!==websiteOrigin||!equal(sent,bridgeSecret))return close()
  const forwarded=new Request(websiteOrigin+route,req)
  for(const key of ['x-matchly-website-bridge','x-matchly-canonical-origin','authorization','apikey'])
   forwarded.headers.delete(key)
  let result
  if(modules.has(route)||route.endsWith('/form.css')||route.endsWith('/form.mjs')){
   if(req.method!=='GET')return close()
   result=await formAssets(forwarded)
  }else if(route==='/api/aanmelden/bestand'){
   if(typeof upload!=='function')return close()
   result=await upload(forwarded)
  }else if(['/api/aanmelden/catalogus','/api/aanmelden/clubzoeken'].includes(route)){
   if(typeof discovery!=='function')return close()
   result=await discovery(forwarded)
  }else if(route==='/api/aanmelden/status'||route==='/api/aanmelden/opslaan'){
   if(req.method!==(route.endsWith('/status')?'GET':'POST')||
       (req.method==='POST'&&req.headers.get('origin')!==websiteOrigin))return close()
   result=await formState(forwarded)
  }else result=await mount.fetch(forwarded)
  const headers=new Headers(result.headers)
  headers.set('x-matchly-club-signup','v1')
  headers.set('cache-control','no-store')
  return new Response(result.body,{status:result.status,headers})
 }
}
