// Live view for the commercial controller. Reuses the existing Matchly form
// layout and CSS classes; no owner trial endpoint, local storage or demo rows.
import {mountCommercialEditor,sections} from './club-web-browser-transport.mjs'

const meta={
 club:['Club','Zoek je club of vul de clubnaam zelf in.'],
 team:['Team','Gebruik jullie eigen teamnaam, bijvoorbeeld Heren 1 of O13.'],
 colors:['Clubkleuren','Kies de primaire en secundaire kleur.'],
 venue:['Sportpark','Voor de thuispost kies je naam of adres. Bij uitwedstrijden blijft het adres leidend.'],
 sponsors:['Sponsoren','Kies wie hoofdsponsor is en controleer de logo’s.'],
 program:['Wedstrijdprogramma','Controleer de wedstrijden of voeg ze handmatig toe.'],
 photos:['Wedstrijdfoto’s','Voeg optioneel wedstrijdfoto’s toe.'],
 terms:['Contact en akkoord','Vul het e-mailadres voor de bevestiging in en controleer de voorwaarden.'],
 offer:['Pakket en betaalperiode','Kies een bestaand Matchly-pakket. Je ziet de gecontroleerde prijs vóór je betaalt.'],
 summary:['Eindoverzicht','Controleer alles en pas aan wat nog niet klopt.'],
}
const palette=['#ffffff','#eeeeee','#c4c8cf','#808692','#434b58','#171a24','#000000',
 '#ffdd55','#ecb233','#f97929','#e9474e','#b21e33','#661d35','#e21d82','#ef91be','#d7a4f0',
 '#913bc4','#542a8a','#312761','#16357c','#0353eb','#36a9ed','#90c0f0','#7be1dd','#1d9d9b',
 '#146249','#39a857','#91bd46','#afb94a','#8e5d30','#673d27','#e1c3a1']
const errors={
 invalid_link:'Deze link klopt niet. Open de aanmeldlink die je van Matt kreeg.',
 review_required:'Open je geldige aanmeldlink van Matt. Controleer eerst je volledige overzicht als je al in de aanmelding zit.',
 refresh_draft:'De aanmelding is ergens anders gewijzigd. Controleer de opgeslagen gegevens en probeer opnieuw.',
 invalid_edit:'Controleer de ingevulde gegevens. Er is niets opgeslagen.',
 checkout_held:'De betaallink is nog niet beschikbaar. Er is geen betaling op deze pagina bevestigd.',
 review_price_changed:'De pakketprijs is gewijzigd. Ga niet verder met de oude prijs.',
 promo_requires_review:'De code kon niet worden toegepast.',
}

export function mountExistingMatchlyPage({doc=document,transport,location=window.location,editors}={}){
 // Only mount on the separate new route, with actual application integrations.
 const delegated=['club','sponsors','program','photos','terms','offer']
 if(location.pathname!=='/club-aanmelden'||!delegated.every(k=>typeof editors?.[k]==='function'))
  throw Error('commercial_editors_not_configured')
 const $=id=>doc.getElementById(id)
 const form=$('step-form'),fields=$('fields'),status=$('error'),next=$('next'),back=$('back'),title=$('title')
 if([form,fields,status,next,back,title,$('intro'),$('step-count'),$('progress')].some(x=>!x))
  throw Error('commercial_page_shell_not_configured')
 const node=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n}
 const btn=(label,run)=>{const n=node('button',label);n.type='button';n.className='secondary';n.onclick=run;return n}
 const option=(value,label)=>{const n=node('option',label);n.value=value;return n}
 const field=(label,name,{type='text',value='',optional=false,maxLength,placeholder,choices}={})=>{
  const l=node('label',label), el=node(choices?'select':'input')
  if(choices)el.append(...choices.map(([v,t])=>option(v,t)));else el.type=type
  el.name=name;el.setAttribute("aria-label",label);el.value=value;el.required=!optional
  if(maxLength)el.maxLength=maxLength
  if(placeholder)el.placeholder=placeholder
  l.append(el);fields.append(l);return el
 }
 const simple={
  team:({value})=>{
   const el=field('Teamnaam','team',{value,maxLength:100,placeholder:'Bijvoorbeeld Heren 1 of O13'})
   return ()=>el.value.trim()
  },
  colors:({value={}})=>{
   const inputs=[['primary','Primaire kleur'],['secondary','Secundaire kleur']].map(([key,label])=>{
    const el=field(label,key,{type:'color',value:value[key]??'#ffffff'})
    const swatch=node('output',value[key]?'Gekozen kleur':'Kies een kleur')
    const grid=node('div');grid.className='color-grid';grid.setAttribute('aria-label',label+' kleurpalet')
    const group=el.parentNode
    group.className='palette-set'
    group.insertAdjacentElement('afterend',grid)
    group.append(swatch)
    let chosen=!!value[key]
    const select=()=>{
     chosen=true;swatch.textContent='Gekozen kleur'
     for(const b of grid.children)b.setAttribute('aria-pressed',String(b.dataset.color===el.value))
    }
    for(const color of palette){
     const b=btn('',()=>{el.value=color;select()});b.className='swatch';b.dataset.color=color
     b.setAttribute('aria-label',color);b.setAttribute('aria-pressed',String(chosen&&color===el.value))
     b.style.setProperty('--swatch',color);grid.append(b)
    }
    el.addEventListener('input',select)
    group.insertAdjacentElement('afterend',btn('Gebruik deze kleur',select))
    return [key,()=>{if(!chosen)throw Error('invalid_edit');return el.value}]
   })
   return ()=>Object.fromEntries(inputs.map(([key,get])=>[key,get()]))
  },
  venue:({value={}})=>{
   const controls=[
    ['venueName',field('Naam sportpark','venueName',{value:value.venueName,maxLength:140,optional:true,placeholder:'Sportpark De Toekomst'})],
    ['addressLine',field('Straat en huisnummer','addressLine',{value:value.addressLine,maxLength:160})],
    ['postcode',field('Postcode','postcode',{value:value.postcode,maxLength:16})],
    ['city',field('Plaats','city',{value:value.city,maxLength:100})],
    ['display',field('Op de thuispost','display',{value:value.display??'address',choices:[['address','Adres'],['name','Naam sportpark']]})],
   ]
   return ()=>{const out=Object.fromEntries(controls.map(([key,input])=>[key,input.value.trim()]))
    if(out.display==='name'&&!out.venueName)throw Error('invalid_edit');return out}
  },
 }
 function snapshotText(key,value){
  if(typeof value==='string')return value
  if(key==='colors')return [value?.primary,value?.secondary].filter(Boolean).join(' / ')
  if(key==='venue')return [value?.venueName,value?.addressLine,value?.postcode,value?.city,
   value?.display==='name'?'Naam op thuispost':'Adres op thuispost'].filter(Boolean).join(' · ')
  if(key==='program')return (value??[]).map(x=>[x.opponent,x.date,x.time,x.side==='home'?'Thuis':'Uit',
   {competition:'Competitie',friendly:'Oefenwedstrijd',cup:'Beker'}[x.type]].join(' · ')).join('\n')||'Later toevoegen'
  if(key==='sponsors')return (value??[]).map(x=>x.name+(x.role==='main'?' (hoofdsponsor)':'')).join(', ')||'Later toevoegen'
  if(key==='photos')return value?.length?value.length+' toegevoegd':'Later toevoegen'
  if(key==='terms')return [value?.confirmedEmail,value?.accepted?'Akkoord':''].filter(Boolean).join(' · ')
  if(key==='offer'&&value?.currency==='EUR'&&Number.isSafeInteger(value.cents))return [
    editors.planLabel?.(value.id)||value.id,{monthly:'Per maand',seasonal:'Per seizoen',promo_free:'Activering met code'}[value.cycle],
    new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(value.cents/100),
   ].filter(Boolean).join(' · ')
  return 'Niet ingevuld'
 }
 let actions,read,current,epoch=0,running=false
 const explain=e=>{status.textContent=errors[e?.message]??'Dit lukt nu niet. Je opgeslagen aanmelding blijft bewaard.'}
 const setBusy=value=>{running=value;next.disabled=value||!read&&current!=='summary';back.disabled=value}
 const view={
  bind(x){actions=x},
  render({step,draft}){
   const seq=++epoch
   current=step;read=null;fields.replaceChildren();status.textContent='';form.hidden=false
   title.textContent=meta[step][0];$('intro').textContent=meta[step][1]
   const i=step==='summary'?sections.length:sections.indexOf(step)
   $('progress').max=sections.length+1;$('progress').value=i+1
   $('step-count').textContent='Stap '+(i+1)+' van '+(sections.length+1)
   next.textContent=step==='summary'?(draft.state.offer?.cycle==='promo_free'?'Aanmelding afronden':'Akkoord en naar betaling'):'Opslaan en verder'
   const previous=[...sections.slice(0,i)].reverse().find(k=>Object.hasOwn(draft.state,k))
   back.hidden=!previous;back.onclick=()=>{if(!running&&previous)actions.edit(previous)}
   if(step==='summary'){
    for(const k of sections){
     const row=node('div');row.className='summary-row'
     const copy=node('div'), description=node('p',snapshotText(k,draft.state[k]));description.style.whiteSpace='pre-line'
     copy.append(node('strong',meta[k][0]),description)
     row.append(copy,btn('Aanpassen',()=>{if(!running)actions.edit(k)}));fields.append(row)
    }
    setBusy(running)
   }else{
    setBusy(running)
    const editor=simple[step]??editors[step]
    // Each editor gets its own detached container. Late uploads or lookups
    // cannot update the DOM after the user moves to another section.
    const container=node('div');fields.append(container)
    Promise.resolve().then(()=>editor({container,doc,state:draft.state,value:draft.state[step]})).then(fn=>{
     if(seq!==epoch)return
     if(typeof fn!=='function')throw Error('invalid_edit')
     read=fn;setBusy(running)
    }).catch(e=>{if(seq===epoch)explain(e)})
   }
   title.focus()
  },
  showActivation(){
   form.hidden=true;title.textContent='Aanmelding geactiveerd'
   $('intro').textContent='Je kunt terug naar je gesprek met Matt in WhatsApp.'
  },
 }
 form.onsubmit=async e=>{
  e.preventDefault()
  if(running||(!read&&current!=='summary'))return
  setBusy(true);status.textContent=''
  try{if(current==='summary')await actions.checkout();else await actions.save(current,await read())}
  catch(err){explain(err)}finally{setBusy(false)}
 }
 form.hidden=true
 return mountCommercialEditor({view,transport,location}).catch(e=>{explain(e);throw e})
}
