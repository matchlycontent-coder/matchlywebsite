const paths=Object.freeze({catalogue:'/api/aanmelden/catalogus',lookup:'/api/aanmelden/clubzoeken'})
const queryValid=q=>typeof q==='string'&&q.trim().length>=2&&q.trim().length<=80&&/^[\p{L}\p{N} .’'&()/+-]+$/u.test(q.trim())
const reply=(status,body)=>Response.json(body,{status,headers:{'cache-control':'no-store'}})
const quoteOk=q=>['monthly','seasonal'].includes(q?.cycle)&&q.currency==='EUR'&&
 Number.isSafeInteger(q.cents)&&q.cents>0&&q.cents<=10000000

export function createClubWebDiscovery({origin,rpc,readFormSession}){
 return async req=>{
  const u=new URL(req.url),lookup=u.pathname===paths.lookup
  if(u.origin!==origin||u.search||(!lookup&&u.pathname!==paths.catalogue)||
    req.method!==(lookup?'POST':'GET'))return reply(404,{kind:'not_found'})
  if(lookup&&(req.headers.get('origin')!==origin||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??'')))
   return reply(403,{kind:'forbidden'})
  try{
   const session=await readFormSession(req)
   if(session?.source!=='verified_matt'||!session.applicationId)return reply(403,{kind:'review_required'})
   if(lookup){
    const stream=req.body?.getReader()
    if(!stream)return reply(400,{kind:'invalid_edit'})
    let count=0,timer;const chunks=[]
    const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1000)})
    try{
     for(;;){
      const part=await Promise.race([stream.read(),deadline])
      if(!part)return reply(400,{kind:'invalid_edit'})
      if(part.done)break
      count+=part.value.length
      if(count>512)return reply(400,{kind:'invalid_edit'})
      chunks.push(part.value)
     }
    }finally{clearTimeout(timer);void stream.cancel().catch(()=>{})}
    let data
    try{data=JSON.parse(await new Blob(chunks).text())}catch{return reply(400,{kind:'invalid_edit'})}
    if(!data||Object.keys(data).length!==1||!queryValid(data.query))return reply(400,{kind:'invalid_edit'})
    const matches=await rpc('search_clubs_by_word',{search_term:data.query.trim(),max_results:8})
    if(!Array.isArray(matches))return reply(503,{kind:'registration_unavailable'})
    // Return only directory labels. No contact data or arbitrary image URLs.
    const clubs=matches.filter(r=>typeof r?.club_naam==='string'&&r.club_naam.length<=100).slice(0,8)
     .map(r=>({name:r.club_naam,city:typeof r.stad==='string'?r.stad.slice(0,100):''}))
    return reply(200,{kind:'club_directory',clubs})
   }
   const found=await rpc('matchly_list_web_plan_catalogue',{})
   if(!Array.isArray(found))return reply(503,{kind:'registration_unavailable'})
   const plans=found.filter(p=>typeof p?.id==='string'&&typeof p.name==='string'&&Array.isArray(p.quotes))
    .map(p=>({id:p.id,name:p.name,quotes:p.quotes.filter(quoteOk).map(q=>({cycle:q.cycle,cents:q.cents}))}))
    .filter(p=>p.quotes.length)
   return reply(200,{kind:'plan_catalogue',plans})
  }catch{return reply(503,{kind:'registration_unavailable'})}
 }
}

// Browser-side callers for the real website. No direct database key or origin.
export function clubWebDiscoveryClient(fetchImpl=fetch){
 async function request(path,kind,key,body){
  const r=await fetchImpl(path,{credentials:'same-origin',cache:'no-store',redirect:'error',
   ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})})
  if(!r.ok)throw Error('registration_unavailable')
  const out=await r.json()
  if(out.kind!==kind||!Array.isArray(out[key]))throw Error('registration_unavailable')
  return out[key]
 }
 return {
  listPlans:()=>request(paths.catalogue,'plan_catalogue','plans'),
  findClubs:query=>request(paths.lookup,'club_directory','clubs',{query}),
 }
}
