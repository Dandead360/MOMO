(()=>{'use strict';
const $=id=>document.getElementById(id);
const DB='equine-reader-db',STORE='items',KEYS={pdf:'book',csv:'csv',status:'status',pdfjs:'pdfjs',worker:'worker'};
let db,pdf,dict=[],map=new Map(),status={},page=1,scale=0,fitScale=1,selected=null,rendering=0,renderTask=null,libURL,workerURL,pdfLibrary=[],csvLibrary=[],activePdf=null,activeBookName='',lastFocus=null;
const say=t=>$('toast').textContent=t;
function openDB(){return new Promise((res,rej)=>{const r=indexedDB.open(DB,2);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE)};r.onsuccess=()=>{db=r.result;res()};r.onerror=()=>rej(r.error)})}
function get(k){return new Promise((res,rej)=>{const r=db.transaction(STORE).objectStore(STORE).get(k);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function put(k,v){return new Promise((res,rej)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(v,k);tx.oncomplete=res;tx.onerror=()=>rej(tx.error)})}
function norm(s){return String(s??'').normalize('NFKC').toLocaleLowerCase('en-US').replace(/[’‘]/g,"'").replace(/[‐‑‒–—]/g,'-').trim().replace(/\s+/g,' ')}
function detectCSVDelimiter(s){let line=(s.replace(/^\uFEFF/,'').split(/\r?\n/,1)[0]||''),counts={',':0,';':0,'\t':0},quoted=false;for(let i=0;i<line.length;i++){if(line[i]==='"'){if(quoted&&line[i+1]==='"'){i++;continue}quoted=!quoted}else if(!quoted&&Object.prototype.hasOwnProperty.call(counts,line[i]))counts[line[i]]++}return Object.entries(counts).sort((a,b)=>b[1]-a[1])[0][1]?Object.entries(counts).sort((a,b)=>b[1]-a[1])[0][0]:','}
function parseCSV(s){s=String(s??'').replace(/^\uFEFF/,'');const delimiter=detectCSVDelimiter(s);let rows=[],row=[],v='',q=false;for(let i=0;i<s.length;i++){let c=s[i],n=s[i+1];if(c==='"'&&q&&n==='"'){v+='"';i++}else if(c==='"')q=!q;else if(c===delimiter&&!q){row.push(v);v=''}else if((c==='\n'||c==='\r')&&!q){if(c==='\r'&&n==='\n')i++;row.push(v);if(row.some(x=>x.trim()))rows.push(row);row=[];v=''}else v+=c}row.push(v);if(row.some(x=>x.trim()))rows.push(row);if(!rows.length)return[];const headers=rows.shift().map(x=>norm(x).replace(/[ _-]+/g,''));const find=names=>headers.findIndex(h=>names.includes(h));const wi=find(['word','term','english','expression','phrase','واژه','کلمه','اصطلاح']),mi=find(['meaning','translation','persian','farsi','معنی','ترجمه']),di=find(['description','definition','explanation',' توضیحات'.trim(),'توضیح','شرح']);if(wi<0||mi<0)throw Error('ستون‌های word و meaning (یا معادل‌های انگلیسی/فارسی آن‌ها) در CSV پیدا نشدند.');return rows.map(r=>({word:(r[wi]||'').trim(),meaning:(r[mi]||'').trim(),description:(di>=0?(r[di]||''):'').trim()})).filter(x=>x.word)}
function stats(){let k=dict.filter(x=>status[norm(x.word)]==='known').length,u=dict.filter(x=>status[norm(x.word)]==='unknown').length,n=dict.length-k-u;$('total').textContent=dict.length;$('knownCount').textContent=k;$('unknownCount').textContent=u;$('newCount').textContent=n;$('dictCount').textContent=dict.length+' واژه';$('progressBar').style.width=(dict.length?Math.round(k/dict.length*100):0)+'%'}
function renderWords(){let q=norm($('search').value),f=$('filterStatus')?.value||'all',a=dict.filter(x=>(!q||norm(x.word).includes(q)||norm(x.meaning).includes(q)||norm(x.description).includes(q))&&(f==='all'||(f==='new'?!status[norm(x.word)]:status[norm(x.word)]===f))).slice(0,150);$('words').innerHTML=a.map(x=>`<div class="word" data-w="${esc(x.word)}"><span><b dir="ltr">${esc(x.word)}</b><br><span>${esc(x.meaning)}</span></span><span class="badge">${status[norm(x.word)]==='known'?'بلدم':'یادگیری'}</span></div>`).join('')||'موردی پیدا نشد.'}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function setDict(a){let merged=new Map();for(const x of a){let k=norm(x.word);if(k&&!merged.has(k))merged.set(k,x)}dict=[...merged.values()];map=new Map(dict.map(x=>[norm(x.word),x]));stats();renderWords();if(pdf)markWords();else if($('matchNotice'))$('matchNotice').textContent=dict.length?`واژه‌نامه بارگذاری شد: ${dict.length} مدخل · یک کتاب را باز کن تا تطبیق انجام شود.`:'ابتدا فایل CSV واژه‌نامه را اضافه کن.'}
function makeId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
async function saveLibraries(){await put('pdfLibrary',pdfLibrary);await put('csvLibrary',csvLibrary);renderLibraries()}
function renderLibraries(){
 $('pdfLibrary').innerHTML=pdfLibrary.map(x=>`<div class="word"><span>${esc(x.name)} <span class="badge">${x.id===activePdf?'در حال مطالعه':'ذخیره‌شده'}</span></span><span class="row"><button data-openpdf="${esc(x.id)}">بازکردن</button><button data-delpdf="${esc(x.id)}">حذف</button></span></div>`).join('')||'هنوز کتابی اضافه نشده است.';
 $('csvLibrary').innerHTML=csvLibrary.map(x=>`<div class="word"><span>${esc(x.name)} <span class="badge">${x.count} واژه</span></span><button data-delcsv="${esc(x.id)}">حذف</button></div>`).join('')||'هنوز فایل واژگانی اضافه نشده است.';
}
async function activatePdf(id){let x=pdfLibrary.find(v=>v.id===id);if(!x)return;activePdf=id;activeBookName=x.name;await put('activePdf',id);let reading=await get('reading:'+id);scale=reading?.scale||0;await openPdf(x.data,reading);renderLibraries();$('bookTitle').textContent=x.name;say('کتاب «'+x.name+'» باز شد.') }
async function refreshDictionaries(){let all=[];for(const x of csvLibrary)all.push(...x.words);setDict(all)}
function showWord(x,sourceEl){selected=x;lastFocus=sourceEl||document.activeElement;$('sheetBackdrop').hidden=false;$('wordBox').style.display='block';$('word').textContent=x.word;$('meaning').textContent=x.meaning||'معنی ثبت نشده';$('description').textContent=x.description||'';$('known').classList.toggle('selected-status',status[norm(x.word)]==='known');$('unknown').classList.toggle('selected-status',status[norm(x.word)]==='unknown');$('speak').disabled=!('speechSynthesis'in window);$('closeWord').focus({preventScroll:true})}
function closeWord(){if($('wordBox').style.display==='none')return;if('speechSynthesis'in window)speechSynthesis.cancel();$('wordBox').style.display='none';$('sheetBackdrop').hidden=true;if(lastFocus&&lastFocus.isConnected)lastFocus.focus({preventScroll:true})}
async function updateHitStatuses(){for(const el of $('hitLayer').querySelectorAll('[data-w]')){el.classList.toggle('known',status[norm(el.dataset.w)]==='known');el.classList.toggle('unknown',status[norm(el.dataset.w)]==='unknown')}}
async function setStatus(s){if(!selected)return;status[norm(selected.word)]=s;try{await put(KEYS.status,status)}catch(e){say('ذخیره وضعیت ناموفق بود: '+e.message);return}stats();renderWords();updateHitStatuses();$('known').classList.toggle('selected-status',s==='known');$('unknown').classList.toggle('selected-status',s==='unknown')}
function regexEscape(s){return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}
function markWords(){
 const layer=$('hitLayer');if(!layer)return 0;layer.replaceChildren();if(!dict.length)return 0;
 const terms=[...new Set(dict.map(x=>norm(x.word)).filter(Boolean))].sort((a,b)=>b.length-a.length);
 if(!terms.length)return 0;
 // Flatten rendered PDF.js text spans while retaining a pointer to every original DOM character.
 // Matching is exact against normalized CSV entries only; no stemming or plural expansion is performed.
 const walker=document.createTreeWalker($('textLayer'),NodeFilter.SHOW_TEXT);let raw='',rawMap=[],previousSpan=null,previousRect=null;
 while(walker.nextNode()){
  const node=walker.currentNode;if(!node.nodeValue)continue;
  const span=node.parentElement?.closest('#textLayer>span')||node.parentElement;
  if(previousSpan&&span!==previousSpan&&raw&&!/\s$/.test(raw)&&!/^\s/.test(node.nodeValue)){
   const rect=span?.getBoundingClientRect(),font=parseFloat(getComputedStyle(span||node.parentElement).fontSize)||12;
   if(rect&&previousRect){const sameLine=Math.abs((rect.top+rect.bottom-previousRect.top-previousRect.bottom)/2)<font*.55;const gap=rect.left-previousRect.right;if(!sameLine||(sameLine&&gap>Math.max(1,font*.12))){raw+=' ';rawMap.push(null)}}
  }
  for(let i=0;i<node.nodeValue.length;i++){raw+=node.nodeValue[i];rawMap.push({node,offset:i})}
  if(span){previousSpan=span;previousRect=span.getBoundingClientRect()}
 }
 // Normalize compatibility glyphs/case/whitespace without losing source offsets.
 let flat='',charMap=[];for(let i=0;i<raw.length;i++){
  const ch=raw[i],ref=rawMap[i];
  // Synthetic spaces preserve phrase boundaries between PDF.js spans.
  if(!ref){if(ch===' '&&flat&&!flat.endsWith(' ')){flat+=' ';charMap.push(null)}continue}
  if(ch==='\u00ad')continue;
  let piece=ch.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[’‘]/g,"'").replace(/[‐‑‒–—]/g,'-');
  for(const out of piece){if(/\s/.test(out)){if(!flat||flat.endsWith(' '))continue;flat+=' ';charMap.push(ref)}else{flat+=out;charMap.push(ref)}}
 }
 // Trim both arrays together so every normalized character keeps its DOM offset.
 let trimStart=0,trimEnd=flat.length;
 while(trimStart<trimEnd&&/\s/.test(flat[trimStart]))trimStart++;
 while(trimEnd>trimStart&&/\s/.test(flat[trimEnd-1]))trimEnd--;
 flat=flat.slice(trimStart,trimEnd);charMap=charMap.slice(trimStart,trimEnd);
 const unique=[...new Set(terms)];let re;try{re=new RegExp('(^|[^\\p{L}\\p{N}])('+unique.map(regexEscape).join('|')+')(?=$|[^\\p{L}\\p{N}])','giu')}catch(_){re=new RegExp('(^|[^A-Za-z0-9])('+unique.map(regexEscape).join('|')+')(?=$|[^A-Za-z0-9])','gi')}
 let count=0,found=0,m;const paperRect=$('paper').getBoundingClientRect();while((m=re.exec(flat))){const term=m[2],start=m.index+m[1].length,end=start+term.length,a=charMap[start],b=charMap[end-1],x=map.get(norm(term));if(!x)continue;found++;if(!a||!b)continue;const range=document.createRange();try{range.setStart(a.node,a.offset);range.setEnd(b.node,b.offset+1)}catch(_){continue}
  for(const r of range.getClientRects()){if(r.width<1||r.height<1)continue;const hit=document.createElement('button');hit.type='button';hit.className='hit '+(status[norm(x.word)]||'');hit.style.left=(r.left-paperRect.left)+'px';hit.style.top=(r.top-paperRect.top)+'px';hit.style.width=r.width+'px';hit.style.height=r.height+'px';hit.dataset.w=x.word;hit.setAttribute('aria-label',x.word+'؛ '+(x.meaning||'نمایش معنی'));hit.title=x.meaning||x.word;layer.append(hit)}count++;
 }
 const note=$('matchNotice');if(note){note.textContent=dict.length?`واژه‌نامه: ${dict.length} مدخل · واژه پیدا‌شده: ${found} · هایلایت ساخته‌شده: ${count}`:'ابتدا فایل CSV واژه‌نامه را اضافه کن.';note.hidden=false}
 return count;
}
async function loadPdfjs(){if(window.pdfjsLib)return;let a=await get(KEYS.pdfjs),b=await get(KEYS.worker);if(!a||!b){if(!navigator.onLine)throw Error('موتور PDF هنوز دانلود نشده؛ یک‌بار با اینترنت برنامه را باز کن.');$('state').textContent='دریافت موتور PDF…';let urls=['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js','https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'];let rs=await Promise.all(urls.map(u=>fetch(u)));if(rs.some(r=>!r.ok))throw Error('دریافت موتور PDF ناموفق بود.');a=await rs[0].arrayBuffer();b=await rs[1].arrayBuffer();await Promise.all([put(KEYS.pdfjs,a),put(KEYS.worker,b)])}
libURL=URL.createObjectURL(new Blob([a],{type:'text/javascript'}));workerURL=URL.createObjectURL(new Blob([b],{type:'text/javascript'}));await new Promise((res,rej)=>{let s=document.createElement('script');s.src=libURL;s.onload=()=>{try{URL.revokeObjectURL(libURL)}catch(_){}libURL=null;res()};s.onerror=()=>rej(Error('اجرای PDF.js ناموفق بود'));document.head.append(s)});pdfjsLib.GlobalWorkerOptions.workerSrc=workerURL}
async function openPdf(data,reading=null){await loadPdfjs();if(pdf?.destroy)try{await pdf.destroy()}catch(_){}pdf=await pdfjsLib.getDocument({data:new Uint8Array(data)}).promise;page=Math.max(1,Math.min(pdf.numPages,reading?.page||1));if(!reading)scale=0;$('empty').hidden=true;$('paper').hidden=false;$('ptotal').textContent=pdf.numPages;$('stage').scrollTop=0;$('stage').scrollLeft=0;await renderPage({resetScroll:true});if(reading){requestAnimationFrame(()=>{$('stage').scrollTop=reading.scrollTop||0;$('stage').scrollLeft=reading.scrollLeft||0})}}
async function renderPage(options={}){
 if(!pdf)return;
 const id=++rendering,stage=$('stage');
 const oldTop=stage.scrollTop,oldLeft=stage.scrollLeft;
 const oldTopMax=Math.max(1,stage.scrollHeight-stage.clientHeight);
 const oldLeftMax=Math.max(1,stage.scrollWidth-stage.clientWidth);
 const topRatio=oldTop/oldTopMax,leftRatio=oldLeft/oldLeftMax;
 if(renderTask){try{renderTask.cancel()}catch(_){}renderTask=null}
 try{
  const p=await pdf.getPage(page);if(id!==rendering)return;
  const base=p.getViewport({scale:1});
  const avail=Math.max(180,stage.clientWidth-16);
  fitScale=Math.min(2.5,avail/base.width);
  if(!scale)scale=fitScale;
  scale=Math.max(.4,Math.min(3,scale));
  const vp=p.getViewport({scale});
  const ratio=Math.min(window.devicePixelRatio||1,2.5);
  const c=$('pdfCanvas'),ctx=c.getContext('2d',{alpha:false});
  c.width=Math.max(1,Math.ceil(vp.width*ratio));
  c.height=Math.max(1,Math.ceil(vp.height*ratio));
  c.style.width=vp.width+'px';c.style.height=vp.height+'px';
  const paper=$('paper');
  paper.style.width=vp.width+'px';paper.style.height=vp.height+'px';
  for(const idName of ['textLayer','hitLayer']){
   const el=$(idName);el.style.width=vp.width+'px';el.style.height=vp.height+'px';
   el.style.left='0';el.style.top='0';
  }
  $('textLayer').replaceChildren();$('hitLayer').replaceChildren();
  const task=p.render({canvasContext:ctx,viewport:vp,transform:[ratio,0,0,ratio,0,0],background:'rgb(255,255,255)'});
  renderTask=task;await task.promise;
  if(id!==rendering)return;renderTask=null;
  const tc=await p.getTextContent({includeMarkedContent:true});
  const textTask=pdfjsLib.renderTextLayer({textContent:tc,container:$('textLayer'),viewport:vp,textDivs:[],enhanceTextSelection:false});
  if(textTask?.promise)await textTask.promise;else await textTask;
  if(id!==rendering)return;
  const hasText=(tc.items||[]).some(i=>String(i.str||'').trim());
  $('scanNotice').hidden=hasText;
  $('scanNotice').textContent=hasText?'':'این صفحه لایه متن قابل استخراج ندارد؛ نمایش تصویر PDF فعال است اما انتخاب واژه نیازمند OCR است.';
  markWords();
  $('pno').textContent=page;$('zoom').textContent=Math.round(scale*100)+'%';
  $('prev').disabled=page===1;$('next').disabled=page===pdf.numPages;
  $('pageNote').textContent=`صفحه ${page} از ${pdf.numPages} · بزرگ‌نمایی ${Math.round(scale*100)}٪`;
  requestAnimationFrame(()=>{
   if(id!==rendering)return;
   if(options.resetScroll){stage.scrollTop=0;stage.scrollLeft=0}
   else if(anchor){
    const pr=$('paper').getBoundingClientRect(),sr=stage.getBoundingClientRect();
    stage.scrollTop=Math.max(0,stage.scrollTop+pr.top+anchor.pageY*scale-anchor.clientY);
    stage.scrollLeft=Math.max(0,stage.scrollLeft+pr.left+anchor.pageX*scale-anchor.clientX);
   }else{
    stage.scrollTop=topRatio*Math.max(0,stage.scrollHeight-stage.clientHeight);
    stage.scrollLeft=leftRatio*Math.max(0,stage.scrollWidth-stage.clientWidth);
   }
   if(activePdf)put('reading:'+activePdf,{page,scale,scrollTop:stage.scrollTop,scrollLeft:stage.scrollLeft,updatedAt:Date.now()}).catch(()=>{});
  });
 }catch(e){if(e?.name!=='RenderingCancelledException'&&id===rendering)say('خطا در نمایش صفحه: '+e.message)}
}
async function fileToArray(f){return f.arrayBuffer()}
$('fullscreen').onclick=async()=>{
 const on=!document.body.classList.contains('reader-fullscreen');
 document.body.classList.toggle('reader-fullscreen',on);
 $('fullscreen').textContent=on?'خروج از تمام‌صفحه':'تمام‌صفحه';
 $('fullscreen').setAttribute('aria-pressed',String(on));
 $('distraction').setAttribute('aria-pressed',String(document.body.classList.contains('reader-focus')));
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 if(pdf){if(Math.abs(scale-fitScale)<.015)scale=0;renderPage()}
};
$('distraction').onclick=()=>{
 const on=!document.body.classList.contains('reader-focus');
 document.body.classList.toggle('reader-focus',on);
 $('distraction').textContent=on?'خروج از مطالعه متمرکز':'مطالعه متمرکز';
 $('distraction').setAttribute('aria-pressed',String(on));
 requestAnimationFrame(()=>{if(pdf){if(Math.abs(scale-fitScale)<.015)scale=0;renderPage()}});
};
let saveScrollTimer=0;$('stage').addEventListener('scroll',()=>{if(!activePdf||!pdf)return;clearTimeout(saveScrollTimer);saveScrollTimer=setTimeout(()=>put('reading:'+activePdf,{page,scale,scrollTop:$('stage').scrollTop,scrollLeft:$('stage').scrollLeft,updatedAt:Date.now()}).catch(()=>{}),250)},{passive:true});
let sheetTouchY=0;$('wordBox').addEventListener('touchstart',e=>{sheetTouchY=e.touches[0]?.clientY||0},{passive:true});$('wordBox').addEventListener('touchend',e=>{const end=e.changedTouches[0]?.clientY||0;if(end-sheetTouchY>100)closeWord()},{passive:true});
window.addEventListener('resize',()=>{if(!pdf)return;clearTimeout(window.__equineResize);window.__equineResize=setTimeout(()=>{if(Math.abs(scale-fitScale)<.015)scale=0;renderPage()},180)});
function zoomAt(nextScale,clientX,clientY){if(!pdf)return;const stage=$('stage'),paper=$('paper'),sr=stage.getBoundingClientRect(),pr=paper.getBoundingClientRect();const cx=clientX??(sr.left+sr.width/2),cy=clientY??(sr.top+sr.height/2);const anchor={pageX:(cx-pr.left)/Math.max(.01,scale||fitScale),pageY:(cy-pr.top)/Math.max(.01,scale||fitScale),clientX:cx,clientY:cy};scale=Math.max(.4,Math.min(3,nextScale));renderPage({anchor})}
$('prev').onclick=()=>{if(page>1){page--;renderPage({resetScroll:true})}};$('next').onclick=()=>{if(page<pdf.numPages){page++;renderPage({resetScroll:true})}};$('plus').onclick=()=>zoomAt((scale||fitScale)+.15);$('minus').onclick=()=>zoomAt((scale||fitScale)-.15);$('fit').onclick=()=>{scale=0;renderPage({resetScroll:true})};
$('pdfFile').onchange=async e=>{for(const f of [...(e.target.files||[])]){if(f.type!=='application/pdf'&&!f.name.toLowerCase().endsWith('.pdf')){say('فقط فایل PDF پذیرفته می‌شود.');continue}if(!f.size||f.size>250*1024*1024){say('فایل خالی یا بزرگ‌تر از ۲۵۰ مگابایت است: '+f.name);continue}let data=await fileToArray(f);if(new TextDecoder().decode(data.slice(0,5))!=='%PDF-'){say('ساختار فایل PDF معتبر نیست: '+f.name);continue}let id=makeId();pdfLibrary.push({id,name:f.name,data});}await saveLibraries();if(pdfLibrary.length)try{await activatePdf(pdfLibrary[pdfLibrary.length-1].id)}catch(err){say('بازکردن PDF ناموفق بود: '+err.message)}e.target.value=''};
$('csvFile').onchange=async e=>{for(const f of [...(e.target.files||[])]){let words;try{words=parseCSV(await f.text())}catch(err){say('ساختار CSV نامعتبر است: '+err.message);continue}if(!words.length){say('فایل '+f.name+' واژه قابل خواندن نداشت.');continue}csvLibrary.push({id:makeId(),name:f.name,count:words.length,words});}await saveLibraries();await refreshDictionaries();say('مجموعه واژگان اضافه شد.');e.target.value=''};
$('pdfLibrary').onclick=async e=>{let open=e.target.closest('[data-openpdf]'),del=e.target.closest('[data-delpdf]');if(open)await activatePdf(open.dataset.openpdf);if(del){let id=del.dataset.delpdf;pdfLibrary=pdfLibrary.filter(x=>x.id!==id);if(activePdf===id){activePdf=null;if(pdf?.destroy)try{await pdf.destroy()}catch(_){}pdf=null;rendering++;if(renderTask)try{renderTask.cancel()}catch(_){} $('paper').hidden=true;$('empty').hidden=false;$('empty').textContent='یک کتاب از کتابخانه انتخاب کن.';await put('activePdf',null)}await saveLibraries();say('کتاب حذف شد.')}};
$('csvLibrary').onclick=async e=>{let del=e.target.closest('[data-delcsv]');if(del){csvLibrary=csvLibrary.filter(x=>x.id!==del.dataset.delcsv);await saveLibraries();await refreshDictionaries();say('مجموعه واژگان حذف شد.')}};
$('words').onclick=e=>{let el=e.target.closest('[data-w]');if(el){let x=map.get(norm(el.dataset.w));if(x)showWord(x)}};
$('hitLayer').onclick=e=>{let el=e.target.closest('[data-w]');if(el){let x=map.get(norm(el.dataset.w));if(x)showWord(x,el)}};
$('hitLayer').onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&e.target.dataset.w){e.preventDefault();let x=map.get(norm(e.target.dataset.w));if(x)showWord(x,e.target)}};
$('search').oninput=renderWords;$('filterStatus').onchange=renderWords;$('known').onclick=()=>setStatus('known');$('unknown').onclick=()=>setStatus('unknown');$('closeWord').onclick=closeWord;$('sheetBackdrop').onclick=closeWord;document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeWord();return}if(e.key==='Tab'&&$('wordBox').style.display!=='none'){const items=[...$('wordBox').querySelectorAll('button:not(:disabled)')];if(!items.length)return;const first=items[0],last=items[items.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}});
$('speak').onclick=()=>{if(!selected||!speechSynthesis)return;speechSynthesis.cancel();let u=new SpeechSynthesisUtterance(selected.word);u.lang='en-US';u.rate=.85;speechSynthesis.speak(u)};
$('export').onclick=()=>{let blob=new Blob([JSON.stringify({status,exportedAt:new Date().toISOString()},null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='equine-learning-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)};
$('restore').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{let j=JSON.parse(await f.text());if(!j||typeof j!=='object'||Array.isArray(j)||typeof (j.status||j)!=='object')throw Error('invalid');status=j.status||j;await put(KEYS.status,status);stats();renderWords();renderPage();say('پشتیبان بازیابی شد')}catch(_){say('فایل پشتیبان معتبر نیست')}};
async function boot(){try{await openDB();status=await get(KEYS.status)||{};pdfLibrary=await get('pdfLibrary')||[];csvLibrary=await get('csvLibrary')||[];activePdf=await get('activePdf');
// نسخه مستقل: کتاب و واژه‌نامه فقط با انتخاب کاربر افزوده می‌شوند.
// انتقال خودکار فایل‌های نسخه قبلی به کتابخانه جدید
if(!pdfLibrary.length){let old=await get(KEYS.pdf);if(old){pdfLibrary=[{id:makeId(),name:'کتاب قبلی',data:old}];activePdf=pdfLibrary[0].id}}
if(!csvLibrary.length){let old=await get(KEYS.csv);if(old){try{let words=parseCSV(old);if(words.length)csvLibrary=[{id:makeId(),name:'واژه‌نامه قبلی',count:words.length,words}]}catch(err){say('واژه‌نامه قدیمی خودکار منتقل نشد؛ لطفاً CSV را دوباره وارد کنید.')}}}
await saveLibraries();await refreshDictionaries();
if(activePdf&&pdfLibrary.some(x=>x.id===activePdf)){await activatePdf(activePdf)}else if(pdfLibrary.length){await activatePdf(pdfLibrary[0].id)}else{$('empty').textContent='برای شروع، از دکمه «افزودن PDF» یک کتاب انتخاب کن.'}
$('state').textContent=navigator.onLine?'آماده · آنلاین':'آماده · آفلاین';$('offlineInfo').textContent=navigator.onLine?'فایل‌های برنامه و کتاب در حال ذخیره روی دستگاه هستند. پس از تکمیل، می‌توانی اینترنت را خاموش کنی.':'برنامه در حالت آفلاین باز شده است.';if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});if(!pdfLibrary.length||!csvLibrary.length)say('برای افزودن کتاب یا واژه‌نامه از بخش بالای صفحه استفاده کن.');else say('کتابخانه از حافظه دستگاه بارگذاری شد.')}catch(e){$('state').textContent='خطا';say(e.message)}}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&activePdf&&pdf)put('reading:'+activePdf,{page,scale,scrollTop:$('stage').scrollTop,scrollLeft:$('stage').scrollLeft,updatedAt:Date.now()}).catch(()=>{})});
window.addEventListener('pagehide',()=>{if(activePdf&&pdf)put('reading:'+activePdf,{page,scale,scrollTop:$('stage').scrollTop,scrollLeft:$('stage').scrollLeft,updatedAt:Date.now()}).catch(()=>{})});
window.addEventListener('online',()=>$('state').textContent='آنلاین');window.addEventListener('offline',()=>$('state').textContent='آفلاین');
let pinchStartDistance=0,pinchStartScale=1,pinchFactor=1,pinchActive=false,pinchAnchor=null;
const stageEl=$('stage'),paperEl=$('paper');
function touchDistance(t){return Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY)}
function touchMidpoint(t){return {x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2}}
stageEl.addEventListener('touchstart',e=>{
 if(e.touches.length===2&&pdf){
  const mid=touchMidpoint(e.touches),pr=paperEl.getBoundingClientRect();
  pinchStartDistance=touchDistance(e.touches);pinchStartScale=scale||fitScale;pinchFactor=1;pinchActive=true;
  pinchAnchor={pageX:(mid.x-pr.left)/Math.max(.01,pinchStartScale),pageY:(mid.y-pr.top)/Math.max(.01,pinchStartScale),clientX:mid.x,clientY:mid.y};
 }
},{passive:true});
stageEl.addEventListener('touchmove',e=>{
 if(e.touches.length===2&&pinchActive){
  e.preventDefault();const d=touchDistance(e.touches);
  pinchFactor=Math.max(.4/pinchStartScale,Math.min(3/pinchStartScale,d/Math.max(1,pinchStartDistance)));
 }
},{passive:false});
function finishPinch(){
 if(!pinchActive)return;pinchActive=false;
 const next=Math.max(.4,Math.min(3,pinchStartScale*pinchFactor));
 const anchor=pinchAnchor;pinchAnchor=null;
 if(Math.abs(next-(scale||fitScale))>.01){scale=next;renderPage({anchor})}
 pinchStartDistance=0;pinchFactor=1;
}
stageEl.addEventListener('touchend',e=>{if(e.touches.length<2)finishPinch()},{passive:true});
stageEl.addEventListener('touchcancel',finishPinch,{passive:true});
boot();
})();