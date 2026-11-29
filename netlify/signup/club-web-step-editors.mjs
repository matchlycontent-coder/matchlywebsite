import {uploadMatchlySignupAsset} from './club-web-upload.mjs'
import {clubWebDiscoveryClient} from './club-web-discovery.mjs'
import {mountExistingMatchlyPage} from "./club-web-existing-page.mjs"

// Existing Matchly CSV parser, reused without any owner-pilot transport.
const lower=s=>s.trim().toLowerCase()
const goodDate=value=>{
 if(!/^(19|20|21)\d\d-\d{2}-\d{2}$/.test(value))return false
 const dt=new Date(value+'T00:00:00Z')
 return !Number.isNaN(dt.valueOf())&&dt.toISOString().slice(0,10)===value
}
const goodTime=value=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value)
const parseDate=value=>{
 const x=/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(value)
 return x?x[3]+'-'+x[2].padStart(2,'0')+'-'+x[1].padStart(2,'0'):value
}
const parseTime=value=>/^\d:\d{2}$/.test(value)?'0'+value:value
function csvCells(source,separator){
 let field='',line=[],rows=[],quoted=false,closed=false
 const push=()=>{line.push(field.trim());field='';closed=false}
 const next=()=>{push();if(line.some(Boolean))rows.push(line);line=[]}
 for(let i=0;i<source.length;i++){
  const c=source[i]
  if(quoted){
   if(c==='"'&&source[i+1]==='"'){field+='"';i++}
   else if(c==='"'){quoted=false;closed=true}
   else field+=c
  }else if(c===separator)push()
  else if(c==='\n'||c==='\r'){if(c==='\r'&&source[i+1]==='\n')i++;next()}
  else if(c==='"'&&!field&&!closed)quoted=true
  else if(c==='"'||closed&&c!==' ')throw Error('csv_quote')
  else if(!closed)field+=c
 }
 if(quoted)throw Error('csv_quote')
 next()
 return rows
}
export function readClubProgrammeCSV(text){
 if(typeof text!=='string'||text.length>100000)throw Error('csv_size')
 const source=text.replace(/^\uFEFF/,'')
 const required=['tegenstander','datum','tijd','thuis/uit'], optional='type'
 const headersFor=separator=>csvCells(source,separator)
 let parsed=null
 for(const candidate of [';',',']){
  try{
   const rows=headersFor(candidate),header=rows[0]?.map(lower)??[]
   if(required.every(key=>header.includes(key))&&new Set(header).size===header.length&&header.every(key=>[...required,optional].includes(key))){
    parsed={rows,header};break
   }
  }catch{}
 }
 if(!parsed||parsed.rows.length<2||parsed.rows.length>65)throw Error('csv_headers')
 const {rows,header}=parsed
 const sides={thuis:'home',uit:'away'},types={competitie:'competition',beker:'cup',oefen:'friendly',oefenwedstrijd:'friendly'}
 return rows.slice(1).map((row,i)=>{
  const at=key=>row[header.indexOf(key)]??''
  const opponent=at('tegenstander'),date=parseDate(at('datum')),time=parseTime(at('tijd')),side=Object.hasOwn(sides,lower(at('thuis/uit')))?sides[lower(at('thuis/uit'))]:null,typeText=lower(at('type'))
  const type=typeText?(Object.hasOwn(types,typeText)?types[typeText]:null):'competition'
  if(row.length!==header.length||!opponent||opponent.length>100||/[\u0000-\u001f\u007f]/.test(opponent)||!goodDate(date)||!goodTime(time)||!side||!type)throw Error('csv_row:'+String(i+2))
  return {opponent,date,time,side,type}
 })
}

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const invalid=()=>Error('invalid_edit')
const types=[['competition','Competitie'],['cup','Beker'],['friendly','Oefenwedstrijd']]
const sides=[['home','Thuis'],['away','Uit']]
const roles=[['rotating','Roulerend'],['main','Hoofdsponsor'],['club','Clubsponsor']]
const cycles=[['monthly','Per maand'],['seasonal','Per seizoen']]
const eur=new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'})
const photoType='image/png,image/jpeg,image/webp'

// Host supplies the current Matchly adapters. Never provide pilot/mock data as
// a fallback. The upload adapter must return an application-owned asset ID.
export function createMatchlyStepEditors({findClubs,listPlans,uploadAsset,readProgramme,termsUrl}){
 if([findClubs,listPlans,uploadAsset,readProgramme].some(service=>typeof service!=='function'))throw Error('commercial_services_not_configured')
 const legal=new URL(termsUrl)
 if(legal.origin!=='https://matchlyapp.nl'||legal.username||legal.password)throw Error('commercial_terms_missing')
 const labels=new Map()
 function controls({container,doc}){
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el}
  const input=(parent,label,{value='',type='text',options,limit=100,accept,autoComplete}={})=>{
   const l=node('label'),el=node(options?'select':'input')
   l.append(node('span',label))
   if(options)for(const [v,t] of options){const o=node('option',t);o.value=v;el.append(o)}
   else el.type=type
   if(type!=='file')el.value=value
   if(type==='text'||type==='email')el.maxLength=limit
   if(accept)el.accept=accept
   if(autoComplete)el.autocomplete=autoComplete
   el.setAttribute('aria-label',label);l.append(el);parent.append(l);return el
  }
  const button=(parent,label,fn)=>{
   const b=node('button',label);b.type='button';b.className='secondary';b.onclick=fn;parent.append(b);return b
  }
  const notice=node('p');notice.setAttribute('role','status');container.append(notice)
  let pending=0
  const fileAction=(picker,fn)=>{
   picker.addEventListener('change',async()=>{
    const file=picker.files?.[0]
    if(!file)return
    pending++;picker.disabled=true;notice.textContent='Bestand verwerken…'
    try{await fn(file);notice.textContent='Bestand verwerkt.'}
    catch{notice.textContent='Bestand niet verwerkt. Probeer opnieuw of vul de gegevens handmatig in.'}
    finally{pending--;picker.disabled=false;picker.value=''}
   })
  }
  return {node,input,button,notice,fileAction,ready(){if(pending)throw invalid()}}
 }
 async function upload(file,kind){
  if(!Number.isFinite(file.size)||file.size<1||file.size>4_000_000||!photoType.split(',').includes(file.type))throw invalid()
  const result=await uploadAsset({file,kind})
  if(!uuid.test(result?.assetId??''))throw invalid()
  return result.assetId
 }
 return {
  planLabel:id=>labels.get(id),
  club(ctx){
   const {input,button,node,notice}=controls(ctx), {container,value}=ctx
   const name=input(container,'Clubnaam',{value,limit:100})
   const choices=node('ul');let active=0
   name.oninput=()=>{active++;choices.replaceChildren();notice.textContent=''}
   button(container,'Zoek club',async()=>{
    const query=name.value.trim(), request=++active
    choices.replaceChildren()
    if(query.length<2){notice.textContent='Vul ten minste twee letters in.';return}
    notice.textContent='Clubs zoeken…'
    try{
     const found=await findClubs(query)
     if(request!==active)return
     const matches=Array.isArray(found)?found.filter(x=>typeof x?.name==='string'&&x.name.length<=100).slice(0,8):[]
     for(const row of matches){
      const item=node('li')
      button(item,row.name+(typeof row.city==='string'?' · '+row.city:''),()=>{
       name.value=row.name;choices.replaceChildren();notice.textContent='Club gekozen.'
      });choices.append(item)
     }
     notice.textContent=matches.length?'Kies je club of ga verder met de zelf ingevulde naam.':'Geen match. Je kunt zelf de clubnaam invullen.'
    }catch{if(request===active)notice.textContent='Club zoeken lukt nu niet. Je kunt zelf de clubnaam invullen.'}
   });container.append(choices)
   return ()=>{if(!name.value.trim())throw invalid();return name.value.trim()}
  },
  sponsors(ctx){
   const {container,value=[]}=ctx,{input,node,button,fileAction,ready}=controls(ctx)
   const rows=node('div'), editors=new Set();container.append(rows)
   const add=item=>{
    if(editors.size>=20)return
    const fieldset=node('fieldset')
    fieldset.append(node('legend','Sponsor'));rows.append(fieldset)
    const name=input(fieldset,'Naam sponsor',{value:item.name})
    const role=input(fieldset,'Rol',{options:roles,value:item.role??'rotating'})
    let logo=item.logoAssetId??null
    const preview=node('p',logo?'Logo opgeslagen':'Nog geen logo');fieldset.append(preview)
    const picker=input(fieldset,'Logo kiezen of vervangen',{type:'file',accept:photoType})
    fileAction(picker,async file=>{logo=await upload(file,'sponsor_logo');preview.textContent='Logo opgeslagen'})
    button(fieldset,'Logo verwijderen',()=>{if(!picker.disabled){logo=null;preview.textContent='Nog geen logo'}})
    const read=()=>{const n=name.value.trim();if(!n)throw invalid();return {name:n,role:role.value,...(logo?{logoAssetId:logo}:{})}}
    editors.add(read)
    button(fieldset,'Sponsor verwijderen',()=>{if(!picker.disabled){editors.delete(read);fieldset.remove()}})
   }
   value.forEach(add);button(container,'Sponsor toevoegen',()=>add({}))
   return ()=>{ready();return {items:[...editors].map(get=>get())}}
  },
  program(ctx){
   const {container,value=[]}=ctx,{input,node,button,fileAction,ready}=controls(ctx)
   const rows=node('div'), entries=new Set()
   const picker=input(container,'Wedstrijdprogramma uploaden',{type:'file',accept:'.csv,.pdf,application/pdf'})
   container.append(rows)
   const add=row=>{
    if(entries.size>=80)return
    const box=node('fieldset');box.append(node('legend',row.opponent||'Nieuwe wedstrijd'));rows.append(box)
    const opponent=input(box,'Tegenstander',{value:row.opponent})
    const date=input(box,'Datum',{value:row.date,type:'date'})
    const time=input(box,'Tijd',{value:row.time,type:'time'})
    const side=input(box,'Thuis of uit',{value:row.side??'home',options:sides})
    const type=input(box,'Type wedstrijd',{value:row.type??'competition',options:types})
    const read=()=>{const o=opponent.value.trim()
     if(!o||!goodDate(date.value)||!goodTime(time.value)||!side.value||!type.value)throw invalid()
     return {opponent:o,date:date.value,time:time.value,side:side.value,type:type.value}}
    entries.add(read);button(box,'Wedstrijd verwijderen',()=>{entries.delete(read);box.remove()})
   }
   fileAction(picker,async file=>{
    const csv=/\.csv$/i.test(file.name)
    if(file.size===0||file.size>(csv?100000:8*1024*1024))throw invalid()
    const results=csv?readClubProgrammeCSV(await file.text()):await readProgramme(file)
    if(!Array.isArray(results)||!results.length||results.length+entries.size>80)throw invalid()
    for(const row of results){
     if(typeof row?.opponent!=='string'||!row.opponent.trim()||row.opponent.length>100||!goodDate(row.date)||
        !goodTime(row.time)||!sides.some(([s])=>s===row.side)||!types.some(([t])=>t===row.type))throw invalid()
    }
    results.forEach(add)
   })
   value.forEach(add);button(container,'Wedstrijd toevoegen',()=>add({}))
   return ()=>{ready();return {items:[...entries].map(get=>get())}}
  },
  photos(ctx){
   const {container,value=[]}=ctx,{input,node,button,fileAction,ready}=controls(ctx)
   const items=new Set(value.map(x=>x.assetId)), list=node('ol');container.append(list)
   const render=()=>{
    list.replaceChildren()
    ;[...items].forEach((id,i)=>{const row=node('li','Foto '+(i+1));button(row,'Verwijderen',()=>{items.delete(id);render()});list.append(row)})
   }
   const picker=input(container,'Wedstrijdfoto toevoegen',{type:'file',accept:photoType})
   fileAction(picker,async file=>{if(items.size>=12)throw invalid();items.add(await upload(file,'match_photo'));render()})
   render();return ()=>{ready();return {items:[...items].map(assetId=>({assetId}))}}
  },
  terms(ctx){
   const {container,value}=ctx,{input,node}=controls(ctx)
   const email=input(container,'E-mailadres',{type:'email',limit:254,value:value?.confirmedEmail,autoComplete:'email'})
   const confirm=input(container,'Herhaal e-mailadres',{type:'email',limit:254,value:value?.confirmedEmail})
   const link=node('a','Bekijk de voorwaarden');link.href=legal.href;link.target='_blank';link.rel='noopener noreferrer';container.append(link)
   const agreed=input(container,'Ik ga akkoord met de voorwaarden',{type:'checkbox'});agreed.checked=value?.accepted===true
   return ()=>{
    const a=email.value.trim(),b=confirm.value.trim()
    if(!a||!b||!email.checkValidity()||!confirm.checkValidity()||a.toLowerCase()!==b.toLowerCase()||!agreed.checked)throw invalid()
    return {email:a,confirmEmail:b,accepted:true}
   }
  },
  async offer(ctx){
   const {container,value}=ctx,{input,node}=controls(ctx)
   const list=await listPlans()
   const plans=(Array.isArray(list)?list:[]).filter(p=>typeof p?.id==='string'&&p.id.length>0&&p.id.length<=80&&typeof p.name==='string'&&
    Array.isArray(p.quotes)&&p.quotes.some(q=>cycles.some(([id])=>id===q?.cycle)&&Number.isSafeInteger(q.cents)&&q.cents>0))
   if(!plans.length)throw Error('catalogue_unavailable')
   for(const p of plans)labels.set(p.id,p.name)
   const selector=input(container,'Pakket',{options:[['','Kies een pakket'],...plans.map(x=>[x.id,x.name])],value:value?.id})
   const period=input(container,'Betaalperiode',{options:[],value:''})
   const code=input(container,'Kortingscode (optioneel)',{limit:80})
   const copy=node('p',value?.cycle==='promo_free'?'Vul de code opnieuw in om deze te behouden. Zonder code geldt de normale pakketprijs.':'Een code wordt gecontroleerd voordat je de aanmelding afrondt.');container.append(copy)
   const update=preferred=>{
    period.replaceChildren()
    const selected=plans.find(p=>p.id===selector.value)
    for(const [id,title] of cycles){
     const q=selected?.quotes.find(q=>q.cycle===id&&Number.isSafeInteger(q.cents)&&q.cents>0)
     if(q){const el=node('option',title+' · '+eur.format(q.cents/100));el.value=id;period.append(el)}
    }
    if([...period.options].some(o=>o.value===preferred))period.value=preferred
   }
   selector.onchange=()=>update()
   update(value?.cycle)
   return ()=>{
    if(!selector.value||!period.value)throw invalid()
    const supplied=code.value.trim()
    return supplied?{id:selector.value,cycle:'promo_free',code:supplied}:{id:selector.value,cycle:period.value}
   }
  },
 }
}

// Commercial browser entry for the reused page. Do not attach the owner pilot.
export function mountMatchlySignup({services,fetchImpl=fetch,...options}){
 return mountExistingMatchlyPage({...options,editors:createMatchlyStepEditors({...services,...clubWebDiscoveryClient(fetchImpl),uploadAsset:input=>uploadMatchlySignupAsset(input,fetchImpl)})})
}
