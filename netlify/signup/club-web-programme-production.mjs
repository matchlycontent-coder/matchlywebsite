import * as pdfjs from './pdf-core.mjs'
import {readClubProgrammeCSV} from './club-web-step-editors.mjs'
pdfjs.GlobalWorkerOptions.workerSrc='/club-aanmelden/ui/pdf-worker.mjs'
const headers=['tegenstander','datum','tijd','thuis/uit','type']
const required=headers.slice(0,4)
const normalize=s=>s.trim().toLowerCase().replace(/\s+/g,' ').replace(/\s*\/\s*/g,'/')
const quote=s=>'"'+s.replaceAll('"','""')+'"'
function rowsOnPage(items){
 if(!Array.isArray(items)||items.length>16000)throw Error('pdf_limit')
 const rows=[]
 for(const element of items){
  const [,,,,x,y]=element?.transform??[]
  const str=typeof element?.str==='string'?element.str.trim():''
  if(!str||!Number.isFinite(x)||!Number.isFinite(y))continue
  const row=rows.find(r=>Math.abs(r.y-y)<=2)
  if(row)row.cells.push({x,str})
  else rows.push({y,cells:[{x,str}]})
  if(rows.length>1300)throw Error('pdf_limit')
 }
 return rows.sort((a,b)=>b.y-a.y).map(row=>row.cells.sort((a,b)=>a.x-b.x))
}
async function readProgrammePDF(file,pdfjs,readCSV){
 if(!file||!(/\.pdf$/i.test(file.name))||file.size>5_000_000||file.size<6)throw Error('pdf_file')
 const data=new Uint8Array(await file.arrayBuffer())
 if(new TextDecoder().decode(data.subarray(0,5))!=='%PDF-')throw Error('pdf_file')
 const task=pdfjs.getDocument({data,isEvalSupported:false,disableFontFace:true,useSystemFonts:false,disableAutoFetch:true,useWasm:false,disableWorkerRendering:true,enableXfa:false,stopAtErrors:true,verbosity:0})
 const output=[]
 let timer
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('pdf_timeout')),14000)})
 const wait=promise=>Promise.race([promise,deadline])
 try{
  const document=await wait(task.promise)
  if(document.numPages>10||document.numPages<1)throw Error('pdf_limit')
  let rowCount=0
  for(let p=1;p<=document.numPages;p++){
   const page=await wait(document.getPage(p)),content=await wait(page.getTextContent())
   const rows=rowsOnPage(content.items)
   const idx=rows.findIndex(row=>required.every(key=>row.some(c=>normalize(c.str)===key)))
   if(idx<0)throw Error('pdf_headers')
   const columns=rows[idx].filter(c=>headers.includes(normalize(c.str)))
   if(new Set(columns.map(c=>normalize(c.str))).size!==columns.length)throw Error('pdf_headers')
   for(const cells of rows.slice(idx+1)){
    const raw=cells.map(c=>c.str).join(' ')
    if(!raw.trim()||/^pagina\s+\d+\s*(\/\s*\d+)?$/i.test(raw))continue
    const mapped=Object.fromEntries(headers.map(k=>[k,'']))
    for(const cell of cells){
     const col=columns.findLast(c=>c.x<=cell.x+3)
     if(!col)throw Error('pdf_row')
     const key=normalize(col.str)
     mapped[key]+=(mapped[key]?' ':'')+cell.str
    }
    if(required.some(k=>!mapped[k])||++rowCount>64)throw Error('pdf_row')
    output.push(headers.map(k=>quote(mapped[k])).join(';'))
   }
   page.cleanup?.()
  }
  if(!output.length)throw Error('pdf_rows')
  return readCSV(headers.join(';')+'\n'+output.join('\n'))
 }finally{clearTimeout(timer);await task.destroy().catch(()=>{})}
}

export function readProgramme(file){
 // The existing parser handles text PDFs. It cannot extract screenshots or
 // scanned PDFs without a separately verified image recognition adapter.
 return readProgrammePDF(file,pdfjs,readClubProgrammeCSV)
}
