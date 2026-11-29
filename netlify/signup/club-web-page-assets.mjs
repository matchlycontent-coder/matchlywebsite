// Release assets are supplied from the product build, not the demo website.
const sources=Object.freeze({
 'browser.mjs':'club-web-browser-transport.mjs',
 'page.mjs':'club-web-existing-page.mjs',
 'editors.mjs':'club-web-step-editors.mjs',
 'discovery.mjs':'club-web-discovery.mjs',
 'upload.mjs':'club-web-upload.mjs',
 'programme.mjs':'club-web-programme-production.mjs',
 'pdf-core.mjs':'pdf-pilot-core.mjs',
 'pdf-worker.mjs':'pdf-pilot-worker.mjs',
})
const rename=Object.freeze(Object.fromEntries(Object.entries(sources).map(([name,src])=>[src,name])))
const root='/club-aanmelden'
const safeHeaders={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}
const reply=(body,contentType,status=200)=>new Response(body,{status,headers:{...safeHeaders,'content-type':contentType}})
const missing=()=>new Response(null,{status:404,headers:safeHeaders})
const shell=(main,script='')=>'<!doctype html><html lang="nl"><head><meta charset="utf-8">'+
 '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'+
 '<title>Matchly · Aanmelden</title><link rel="stylesheet" href="/club-aanmelden/form.css">'+script+'</head>'+
 '<body><header class="top"><strong>Matchly</strong></header><main>'+main+'</main></body></html>'

export function createClubWebPageAssets({readAsset,termsUrl,whatsappUrl,readVerifiedReturn}){
 const terms=new URL(termsUrl)
 const whatsapp=new URL(whatsappUrl)
 if(whatsapp.origin!=='https://wa.me'||!/^\/[1-9][0-9]{7,14}$/.test(whatsapp.pathname)||
    whatsapp.username||whatsapp.password||whatsapp.search||whatsapp.hash)throw Error('matt_return_required')
 if(terms.origin!=='https://matchlyapp.nl'||terms.username||terms.password||typeof readAsset!=='function'||
  typeof readVerifiedReturn!=='function')throw Error('commercial_page_release_required')
 const renderer={
  signup:()=>reply(shell('<nav>WhatsApp → Aanmelden → Terug naar WhatsApp</nav>'+
   '<div class="progress"><span id="step-count"></span><progress id="progress" aria-label="Voortgang aanmelding"></progress></div>'+
   '<section class="card"><h1 id="title" tabindex="-1">Club aanmelden</h1><p id="intro">Openen…</p>'+
   '<p id="error" role="alert"></p><form hidden id="step-form"><div id="fields"></div>'+
   '<div id="actions"><button id="back" class="secondary" type="button">Vorige</button>'+
   '<button id="next" type="submit">Opslaan en verder</button></div></form>'+
   '<noscript>Open de link uit WhatsApp in een browser met JavaScript.</noscript></section>',
   '<script type="module" src="/club-aanmelden/form.mjs"></script>'),'text/html; charset=utf-8'),
  async paymentReturn(req){
   const receipt=await readVerifiedReturn(req)
   const done=receipt?.kind==='activated'&&receipt?.applicationVerified===true&&
    (receipt?.paymentProofVerified===true||receipt?.promoActivationVerified===true)
   return reply(shell('<section class="card"><h1>'+(done?'Je aanmelding is rond':'We controleren je aanmelding')+
    '</h1><p>'+(done?'Je kunt terug naar je gesprek met Matt in WhatsApp.':
     'Deze pagina bevestigt nog geen betaling. Je hoeft niet opnieuw te betalen om de status te controleren.')+
    '</p><p><a href="'+whatsapp.href+'">Terug naar Matt in WhatsApp</a></p></section>'),'text/html; charset=utf-8')
  },
 }
 return {renderer,async formAssets(req){
  if(req.method!=='GET')return missing()
  const path=new URL(req.url).pathname
  if(path===root+'/form.mjs'){
   return reply("import {mountMatchlySignup} from './ui/editors.mjs';\n"+
    "import {readProgramme} from './ui/programme.mjs';\n"+
    'mountMatchlySignup({services:{readProgramme,termsUrl:'+JSON.stringify(terms.href)+'}})'+
    ".catch(()=>{document.getElementById('intro').textContent='Open je geldige link uit WhatsApp.'});",
    'text/javascript; charset=utf-8')
  }
  if(path===root+'/form.css'){
   const css=await readAsset('aanmelden.css')
   return typeof css==='string'?reply(css,'text/css; charset=utf-8'):missing()
  }
  const prefix=root+'/ui/'
  const name=path.startsWith(prefix)?path.slice(prefix.length):''
  if(!Object.hasOwn(sources,name))return missing()
  const source=await readAsset(sources[name])
  if(typeof source!=='string')return missing()
  const code=source.replace(/(['"])[.][/](club-web-[a-z-]+[.]mjs)\1/g,
   (full,quote,filename)=>Object.hasOwn(rename,filename)?quote+'./'+rename[filename]+quote:full)
  return reply(code,'text/javascript; charset=utf-8')
 }}
}
