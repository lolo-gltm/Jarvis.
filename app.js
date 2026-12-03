(() => {
  'use strict';
  const CORE = window.JarvisCore;
  if (!CORE) throw new Error('No se cargó el núcleo de JARVIS.');
  const STORE_KEY = 'lolo-jarvis-next-v2';
  const LEGACY_STORE_KEY = 'lolo-jarvis-next-v1';
  const $ = (id) => document.getElementById(id);
  const nowISO = () => new Date().toISOString();
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const escapeHTML = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const initial = () => ({
    messages:[{id:uid(),role:'assistant',text:'Hola, Lolo. Soy LOLO JARVIS. Puedo recordar datos que me pidas guardar, encontrar recuerdos relevantes, escuchar “Hola JARVIS” mientras la app está en primer plano, crear temporizadores y preparar acciones seguras para tu teléfono.',at:nowISO()}],
    memories:[], timers:[], voice:true, aiEnabled:false, shareMemoryWithAI:false
  });
  let state;
  try { state = JSON.parse(localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_STORE_KEY) || 'null') || initial(); } catch { state = initial(); }
  if (!Array.isArray(state.messages)) state.messages=[];
  if (!Array.isArray(state.memories)) state.memories=[];
  if (!Array.isArray(state.timers)) state.timers=[];
  let pendingInstall=null, recognition=null, listening=false, pendingAction=null;
  let recognitionMode='manual', wakeEnabled=false, nativeWake=false, nativeDictationActive=false, wakeAwaitingCommand=false, wakeRestartTimer=null, wakeRestartDelay=900, lastSpeechAt=0, nativeAISequence=0;
  const nativeAIPending = new Map();

  function persist(){
    state.messages=state.messages.slice(-100);
    state.memories=state.memories.slice(-80);
    state.timers=state.timers.filter(t=>!t.cancelled).slice(-30);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch { showToast('No hay espacio disponible para guardar los datos. Exportá o borrá elementos.'); }
  }
  function addMessage(role,text){state.messages.push({id:uid(),role,text:String(text),at:nowISO()});persist();renderChat();}
  function showToast(msg){const old=$('toast');if(old)old.remove();const d=document.createElement('div');d.id='toast';d.textContent=msg;d.style.cssText='position:fixed;z-index:99;left:50%;bottom:86px;transform:translateX(-50%);max-width:90vw;padding:12px 16px;border-radius:12px;background:#12334d;border:1px solid #35cfff;color:#eaf7ff;font-size:12px;box-shadow:0 10px 30px #0008';document.body.append(d);setTimeout(()=>d.remove(),3500);}
  function formatTime(iso){return new Date(iso).toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'});}
  function renderChat(){
    const box=$('chatLog');box.textContent='';
    for(const m of state.messages){
      const row=document.createElement('div');row.className=`message ${m.role==='user'?'user':''}`;
      const avatar=document.createElement('div');avatar.className='avatar';avatar.textContent=m.role==='user'?'L':'J';
      const content=document.createElement('div');content.className='bubble';content.textContent=m.text;
      const time=document.createElement('span');time.className='msg-time';time.textContent=formatTime(m.at);
      content.append(time);row.append(avatar,content);box.append(row);
    }
    box.scrollTop=box.scrollHeight;$('chatCount').textContent=`${state.messages.length} mensajes guardados`;
  }
  const tokens=CORE.tokens;
  const memoryCategory=CORE.classifyMemory;
  function addMemory(text){
    const result=CORE.upsertMemory(state.memories,text,uid,nowISO());if(!result.ok)return false;state.memories=result.items;
    persist();renderMemory($('memorySearch')?.value||'');return true;
  }
  function rankMemories(query,limit=6){return CORE.rankMemories(state.memories,query,limit);}
  function renderMemory(filter=''){
    const box=$('memoryList');box.textContent='';$('memoryCount').textContent=state.memories.length;$('memorySubcount').textContent=`${state.memories.length} elementos`;
    const f=normalize(filter);const items=state.memories.filter(m=>!f||normalize(`${m.text} ${m.category||''}`).includes(f));
    if(!items.length){const e=document.createElement('div');e.className='empty';e.textContent=state.memories.length?'No encontré recuerdos con esa búsqueda.':'Todavía no guardaste recuerdos. Podés escribir uno arriba o decir “recordá que…” en el chat.';box.append(e);return;}
    items.forEach(m=>{const row=document.createElement('div');row.className='memory-row';const wrap=document.createElement('div');wrap.style.minWidth='0';const s=document.createElement('span');s.textContent=m.text;const meta=document.createElement('small');meta.style.cssText='display:block;color:var(--muted);font-size:10px;margin-top:4px';meta.textContent=`${m.category||memoryCategory(m.text)} · ${new Date(m.updatedAt||m.createdAt||Date.now()).toLocaleDateString('es-AR')}`;wrap.append(s,meta);const b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Eliminar recuerdo');b.textContent='×';b.onclick=()=>{state.memories=state.memories.filter(x=>x.id!==m.id);persist();renderMemory($('memorySearch')?.value||'');};row.append(wrap,b);box.append(row);});
  }
  function renderTimers(){const box=$('timerList');box.textContent='';const active=state.timers.filter(t=>!t.done&&!t.cancelled);if(!active.length){const e=document.createElement('div');e.className='empty';e.textContent='No hay temporizadores activos.';box.append(e);return;}active.forEach(t=>{const row=document.createElement('div');row.className='timer';const left=document.createElement('div');const b=document.createElement('b');b.textContent=t.label;const sm=document.createElement('small');sm.textContent='Aviso local';left.append(b,sm);const right=document.createElement('div');right.style.display='flex';right.style.alignItems='center';const tm=document.createElement('time');tm.id=`timer-${t.id}`;tm.textContent=remaining(t);const x=document.createElement('button');x.className='mini-btn';x.textContent='×';x.setAttribute('aria-label','Cancelar temporizador');x.onclick=()=>{t.cancelled=true;persist();renderTimers();};right.append(tm,x);row.append(left,right);box.append(row);});}
  function remaining(t){return Math.max(0,Math.ceil((t.endAt-Date.now())/1000));}
  function checkTimers(){let changed=false;for(const t of state.timers){if(!t.done&&!t.cancelled&&t.endAt<=Date.now()){t.done=true;changed=true;fireTimer(t);}}if(changed){persist();renderTimers();}else{for(const t of state.timers){if(!t.done&&!t.cancelled){const el=$(`timer-${t.id}`);if(el){const r=remaining(t);el.textContent=`${Math.floor(r/60).toString().padStart(2,'0')}:${(r%60).toString().padStart(2,'0')}`;}}}}}
  function fireTimer(t){
    addMessage('assistant',`Terminó el temporizador: ${t.label}.`);
    try{const Ctx=window.AudioContext||window.webkitAudioContext;if(Ctx){const ctx=new Ctx();const osc=ctx.createOscillator(),gain=ctx.createGain();osc.connect(gain);gain.connect(ctx.destination);osc.frequency.value=880;gain.gain.value=.06;osc.start();osc.stop(ctx.currentTime+.6);}}catch{}
    if('Notification' in window && Notification.permission==='granted'){try{new Notification('LOLO JARVIS',{body:`Terminó: ${t.label}`,icon:'/icons/jarvis-192.png'});}catch{}}
    speak(`Terminó el temporizador: ${t.label}`);
  }
  async function askNotification(){if(!('Notification' in window)||Notification.permission!=='default')return;try{await Notification.requestPermission();}catch{}}
  function addTimer(seconds,label){if(!Number.isFinite(seconds)||seconds<1||seconds>86400){addMessage('assistant','Puedo crear temporizadores entre 1 segundo y 24 horas.');return;}const t={id:uid(),label,endAt:Date.now()+seconds*1000,createdAt:Date.now(),done:false,cancelled:false};state.timers.push(t);persist();renderTimers();askNotification();addMessage('assistant',`Listo. Inicié un temporizador de ${label}. Dejá JARVIS abierto para el aviso más fiable; Android puede suspender las páginas en segundo plano.`);}
  function setPendingAction(label,url,description){
    let safe;try{safe=new URL(url,location.href);}catch{showToast('Destino inválido.');return;}
    if(!CORE.isAllowedActionUrl(safe.href)){showToast('Destino no permitido.');return;}
    pendingAction={label,url:safe.href,description};renderPending();
  }
  function renderPending(){const box=$('pendingAction');box.textContent='';if(!pendingAction){box.hidden=true;return;}box.hidden=false;const card=document.createElement('div');card.className='action-card';const text=document.createElement('div');const b=document.createElement('b');b.textContent=pendingAction.label;const p=document.createElement('p');p.textContent=pendingAction.description;text.append(b,p);const open=document.createElement('a');open.href=pendingAction.url;open.target=pendingAction.url.startsWith('https:')?'_blank':'_self';open.rel='noopener noreferrer';open.textContent=pendingAction.url.startsWith('tel:')?'Abrir teléfono':pendingAction.url.startsWith('sms:')?'Abrir mensajes':'Abrir';const cancel=document.createElement('button');cancel.textContent='Cancelar';cancel.onclick=()=>{pendingAction=null;renderPending();};const actions=document.createElement('div');actions.style.display='flex';actions.style.gap='6px';actions.append(open,cancel);card.append(text,actions);box.append(card);}
  const actionMap={
    youtube:q=>setPendingAction('Buscar en YouTube',`https://www.youtube.com/results?search_query=${encodeURIComponent(q||'')}`,'Se abrirá YouTube en una pestaña nueva.'),
    google:q=>setPendingAction('Buscar en Google',`https://www.google.com/search?q=${encodeURIComponent(q||'')}`,'Se abrirá una búsqueda de Google.'),
    maps:q=>setPendingAction('Abrir Google Maps',`https://www.google.com/maps/search/${encodeURIComponent(q||'')}`,'Se abrirá Google Maps.'),
    whatsapp:()=>setPendingAction('Abrir WhatsApp','https://web.whatsapp.com/','Se abrirá WhatsApp Web o la aplicación si Android reconoce el enlace.'),
    gmail:()=>setPendingAction('Abrir Gmail','https://mail.google.com/','Se abrirá Gmail.'),
    spotify:()=>setPendingAction('Abrir Spotify','https://open.spotify.com/','Se abrirá Spotify Web o la aplicación si está instalada.'),
    calendar:()=>setPendingAction('Abrir Google Calendar','https://calendar.google.com/calendar/u/0/r','Se abrirá tu calendario.'),
    call:number=>{const digits=CORE.sanitizePhone(number);if(!digits){addMessage('assistant','Decime un número de teléfono válido, incluyendo el código de país.');return;}setPendingAction('Llamar a este número',`tel:${digits}`,'No se realizará la llamada hasta que confirmes y toques Abrir teléfono.');},
    sms:(number,body)=>{const digits=CORE.sanitizePhone(number);if(!digits){addMessage('assistant','Necesito un número válido con código de país para preparar el mensaje.');return;}setPendingAction('Preparar mensaje de texto',`sms:${digits}?body=${encodeURIComponent(String(body||''))}`,'Se abrirá la aplicación de mensajes con el texto preparado. No se enviará automáticamente.');}
  };
  function normalize(s){return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();}
  function parseLocal(text){
    const raw=text.trim(),n=normalize(raw);let m;
    const memoryFact=CORE.parseMemorySaveCommand(raw);if(memoryFact){const fact=memoryFact;if(fact.length>2&&addMemory(fact)){addMessage('assistant',`Guardé este recuerdo en tu dispositivo: “${fact}”. Lo voy a recuperar cuando sea relevante. Podés verlo o borrarlo en Memoria.`);return true;}}
    if(n.includes('olvida todos los recuerdos')||n.includes('borra toda la memoria')){state.memories=[];persist();renderMemory();addMessage('assistant','Listo: eliminé todos los recuerdos locales.');return true;}
    if((m=n.match(/^(?:olvida|borra|elimina) (?:el recuerdo de |el recuerdo |que )?(.+)$/))){const q=m[1].trim();const hits=rankMemories(q,10);if(hits.length===1){state.memories=state.memories.filter(x=>x.id!==hits[0].id);persist();renderMemory();addMessage('assistant',`Eliminé el recuerdo: “${hits[0].text}”.`);}else if(hits.length>1){addMessage('assistant','Encontré varios recuerdos parecidos. Abrí Memoria y buscá cuál querés eliminar.');}else addMessage('assistant','No encontré un recuerdo que coincida con eso.');return true;}
    if(n.includes('que recordas')||n.includes('que recuerdas')||n.includes('mostrame mi memoria')||n.includes('que sabes de mi')){const query=raw.replace(/qué|que|recordás|recuerdas|mostrame|mi|memoria|sabes|de|mí/gi,' ').trim();const hits=rankMemories(query,6);if(!hits.length){addMessage('assistant','Todavía no tengo recuerdos guardados que coincidan. Podés decir “recordá que…” para guardar uno.');}else{addMessage('assistant','Esto es lo que recuerdo'+(query?' sobre ese tema':'')+':\n'+hits.map(x=>'• '+x.text).join('\n'));}return true;}
    if((m=n.match(/(?:temporizador|timer|cuenta regresiva)(?: de)?\s+(\d+)\s*(segundos?|seg|minutos?|min|horas?|h)\b/))){const qty=Number(m[1]),unit=m[2];let sec=qty;if(unit.startsWith('min'))sec*=60;else if(unit.startsWith('hora')||unit==='h')sec*=3600;const label=unit.startsWith('seg')?`${qty} segundos`:unit.startsWith('min')?`${qty} minutos`:`${qty} horas`;addTimer(sec,label);return true;}
    if(n.includes('que hora es')||n.includes('decime la hora')||n==='hora'){addMessage('assistant',`Son las ${new Date().toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'})}.`);return true;}
    if(n.includes('que dia es')||n.includes('fecha de hoy')){addMessage('assistant',`Hoy es ${new Date().toLocaleDateString('es-AR',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}.`);return true;}
    if((m=n.match(/(?:busca|buscame|buscar)\s+(.+?)\s+(?:en )?youtube$/))|| (m=n.match(/(?:busca|buscame|buscar)\s+en youtube\s+(.+)$/))|| (m=n.match(/youtube\s+(?:sobre|de)\s+(.+)/))){actionMap.youtube(m[1]);addMessage('assistant',`Preparé una búsqueda de YouTube sobre “${m[1]}”. Confirmá con el botón Abrir.`);return true;}
    if((m=n.match(/(?:busca|buscame|buscar)\s+(.+?)(?:\s+en google)?$/)) && !n.includes('youtube')){const q=m[1].replace(/\s+en google$/,'');actionMap.google(q);addMessage('assistant',`Preparé una búsqueda web de “${q}”. Confirmá con el botón Abrir.`);return true;}
    if((m=n.match(/^(?:llama|llamar|llama por telefono)\s+(?:(?:a|al) )?([+0-9][0-9 +()-]{5,20})$/))){actionMap.call(m[1]);return true;}
    if((m=n.match(/^(?:manda|mandá|enviar|envia|enviá) (?:un )?(?:sms|mensaje) (?:a )?([+0-9][0-9 +()-]{5,20})\s+(.+)$/))){actionMap.sms(m[1],m[2]);return true;}
    if(/^(?:abrir|abre|abrí|anda a|andá a) youtube$/.test(n)||n==='youtube'){actionMap.youtube('');addMessage('assistant','Puedo abrir YouTube. Confirmá con el botón Abrir.');return true;}
    if(/^(?:abrir|abre|abrí) (?:google maps|maps|mapas)$/.test(n)||n==='mapas'){actionMap.maps('');addMessage('assistant','Puedo abrir Google Maps. Confirmá con el botón Abrir.');return true;}
    if(/^(?:abrir|abre|abrí) whatsapp$/.test(n)){actionMap.whatsapp();addMessage('assistant','Puedo abrir WhatsApp. Confirmá con el botón Abrir.');return true;}
    if(/^(?:abrir|abre|abrí) gmail$/.test(n)){actionMap.gmail();addMessage('assistant','Puedo abrir Gmail. Confirmá con el botón Abrir.');return true;}
    if(/^(?:abrir|abre|abrí) spotify$/.test(n)){actionMap.spotify();addMessage('assistant','Puedo abrir Spotify. Confirmá con el botón Abrir.');return true;}
    if(/^(?:abrir|abre|abrí) calendario$/.test(n)){actionMap.calendar();addMessage('assistant','Puedo abrir tu calendario. Confirmá con el botón Abrir.');return true;}
    if(n.includes('que podes hacer')||n.includes('ayuda')||n.includes('comandos')){addMessage('assistant','Puedo guardar y recuperar recuerdos (“recordá que…”, “qué recordás sobre…”), crear temporizadores, decir la hora, buscar en Google o YouTube, abrir Maps, WhatsApp, Gmail, Spotify y Calendar, y preparar llamadas o SMS con confirmación. También puedo escuchar “Hola JARVIS” mientras la app permanece visible.');return true;}
    return false;
  }
  function nativeAsk(payload){
    return new Promise((resolve,reject)=>{
      if(!window.JarvisNative||typeof window.JarvisNative.askGemini!=='function'){reject(new Error('La conexión nativa con Gemini no está disponible en esta versión.'));return;}
      const id=`jarvis-${Date.now()}-${++nativeAISequence}`;const timeout=setTimeout(()=>{nativeAIPending.delete(id);reject(new Error('Gemini está tardando demasiado en responder. Revisá Internet y probá de nuevo.'));},180000);
      nativeAIPending.set(id,{resolve,reject,timeout});
      try{window.JarvisNative.askGemini(JSON.stringify({requestId:id,...payload}));}catch(e){clearTimeout(timeout);nativeAIPending.delete(id);reject(e);}
    });
  }
  window.onJarvisNativeAIResult=(id,resultJson)=>{
    const p=nativeAIPending.get(String(id));if(!p)return;clearTimeout(p.timeout);nativeAIPending.delete(String(id));
    try{const result=JSON.parse(resultJson);if(result.ok&&typeof result.text==='string')p.resolve({text:result.text});else p.reject(new Error(result.error||'Error en la IA Android.'));}catch{p.reject(new Error('Respuesta nativa inválida.'));}
  };
  async function askAI(){
    const msgs=state.messages.filter(m=>m.role==='user'||m.role==='assistant').slice(-12).map(m=>({role:m.role,content:m.text}));
    const lastUser=msgs.filter(m=>m.role==='user').slice(-1)[0]?.content||'';
    const relevantMemory=state.shareMemoryWithAI?rankMemories(lastUser,8).map(m=>m.text):[];
    const payload={messages:msgs,memory:relevantMemory};
    try{
      let data;
      if(window.JarvisNative&&typeof window.JarvisNative.askGemini==='function'){
        data=await nativeAsk(payload);
      }else{
        const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json','x-jarvis-access-code':sessionStorage.getItem('jarvis-access-code')||''},body:JSON.stringify(payload)});
        data=await response.json().catch(()=>({}));
        if(!response.ok){if(response.status===503)throw new Error(data.error||'La IA web todavía no está configurada en el servidor.');throw new Error(data.error||`Error del servidor (${response.status}).`);}
      }
      if(typeof data.text!=='string'||!data.text.trim())throw new Error('La IA devolvió una respuesta vacía.');
      addMessage('assistant',data.text.trim());if(state.voice)speak(data.text.trim());
    }catch(err){addMessage('assistant',`${err.message||'No pude conectar con la IA.'}\n\nLos comandos locales y la memoria siguen disponibles. Revisá la conexión a Internet, la clave y los límites gratuitos de Gemini en Ajustes.`);}
  }
  let busy=false;
  let nativeGeminiConfigured=false;
  async function sendMessage(text){const value=String(text||'').trim();if(!value||busy)return;$('messageInput').value='';$('messageInput').style.height='auto';addMessage('user',value);if(normalize(value)==='hola jarvis'||normalize(value)==='hey jarvis'){addMessage('assistant','Te escucho. ¿Qué necesitás?');if(state.voice)speak('Te escucho. ¿Qué necesitás?');return;}const before=state.messages.length;if(parseLocal(value)){if(state.voice&&state.messages.length>before)speak(state.messages[state.messages.length-1].text);return;}if(!state.aiEnabled && !(window.JarvisNative&&typeof window.JarvisNative.askGemini==='function')){const msg='Esa pregunta necesita IA. Configurá Gemini desde Ajustes. Tus comandos locales y recuerdos siguen funcionando.';addMessage('assistant',msg);if(state.voice)speak(msg);return;}busy=true;const status=$('statusPill');status.textContent='◌ PROCESANDO';try{await askAI();}finally{busy=false;status.textContent=(window.JarvisNative&&typeof window.JarvisNative.askGemini==='function')?(nativeGeminiConfigured?'● GEMINI ACTIVO':'● CONFIGURAR GEMINI'):'● APP ACTIVA';}}
  let voiceList=[];
  function chooseVoice(){voiceList=window.speechSynthesis?.getVoices?.()||[];return voiceList.find(v=>/^es-AR/i.test(v.lang))||voiceList.find(v=>/^es/i.test(v.lang))||null;}
  function speak(text){
    if(!state.voice||!('speechSynthesis' in window))return;
    try{speechSynthesis.cancel();const clean=String(text).replace(/https?:\/\/\S+/g,'enlace').slice(0,1200);const u=new SpeechSynthesisUtterance(clean);u.lang='es-AR';u.rate=1.0;u.pitch=.96;const v=chooseVoice();if(v)u.voice=v;u.onerror=()=>showToast('No se pudo reproducir la respuesta de voz. Podés seguir usando el chat.');speechSynthesis.speak(u);}catch{showToast('La salida de voz no está disponible en este momento.');}
  }
  function updateWakeUI(){const s=$('wakeStatus'),b=$('toggleWake');if(!s||!b)return;s.classList.toggle('active',wakeEnabled);s.textContent=wakeEnabled?'Escuchando “Hola JARVIS”':'Palabra clave desactivada';b.textContent=wakeEnabled?'Desactivar palabra clave':'Activar “Hola JARVIS”';$('voiceChip').textContent=wakeEnabled?'PALABRA CLAVE ACTIVA':'VOZ DISPONIBLE';}
  function stopWakeWord(reason=''){wakeEnabled=false;wakeAwaitingCommand=false;if(wakeRestartTimer)clearTimeout(wakeRestartTimer);wakeRestartTimer=null;if(recognition){try{recognition.stop();}catch{}}if(nativeWake&&window.JarvisNative&&typeof window.JarvisNative.stopWakeWord==='function'){try{window.JarvisNative.stopWakeWord();}catch{}}nativeWake=false;updateWakeUI();if(reason)showToast(reason);}
  function scheduleWakeRestart(delay){if(!wakeEnabled||document.hidden)return;if(wakeRestartTimer)clearTimeout(wakeRestartTimer);wakeRestartTimer=setTimeout(()=>{wakeRestartTimer=null;startRecognition('wake');},delay);}
  function processWakeTranscript(text){
    const raw=String(text||'').trim();if(!raw)return;
    if(wakeAwaitingCommand){wakeAwaitingCommand=false;const followUp=CORE.splitWakeCommand(raw);sendMessage(followUp.triggered&&followUp.command?followUp.command:raw);return;}
    const wake=CORE.splitWakeCommand(raw);if(!wake.triggered)return;
    if(wake.command){sendMessage(wake.command);}else{wakeAwaitingCommand=true;showToast('Te escucho. Decime tu orden.');speak('Te escucho.');}
  }
  function startRecognition(mode='manual'){
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SR){showToast('Este navegador no ofrece reconocimiento de voz. Usá el chat escrito.');stopWakeWord();return;}
    if(listening&&recognition){try{recognition.stop();}catch{}}
    try{
      recognition=new SR();recognitionMode=mode;recognition.lang='es-AR';recognition.continuous=mode==='wake';recognition.interimResults=false;recognition.maxAlternatives=3;
      recognition.onstart=()=>{listening=true;$('micBtn').classList.add('listening');$('micBtn').textContent='■';$('statusPill').textContent=mode==='wake'?'● PALABRA CLAVE ACTIVA':'● ESCUCHANDO';if(mode==='manual')showToast('Estoy escuchando. Hablá ahora.');};
      recognition.onresult=e=>{let transcript='';for(let i=e.resultIndex||0;i<e.results.length;i++){const r=e.results[i];if(r.isFinal&&r[0]&&(!Number.isFinite(r[0].confidence)||r[0].confidence>=.35))transcript+=` ${r[0].transcript}`;}transcript=transcript.trim();if(!transcript)return;lastSpeechAt=Date.now();if(mode==='wake')processWakeTranscript(transcript);else sendMessage(transcript);};
      recognition.onerror=e=>{const fatal=['not-allowed','service-not-allowed','audio-capture'].includes(e.error);if(e.error!=='no-speech'&&e.error!=='aborted')showToast(`Error de voz: ${e.error}. ${fatal?'Revisá permisos o el servicio de voz de Android.':''}`);if(fatal&&mode==='wake')stopWakeWord();};
      recognition.onend=()=>{listening=false;$('micBtn').classList.remove('listening');$('micBtn').textContent='🎙';$('statusPill').textContent=wakeEnabled?'● ESPERANDO “JARVIS”':'● LOCAL ACTIVO';if(mode==='wake'&&wakeEnabled){wakeRestartDelay=Math.min(6500,Math.max(1000,wakeRestartDelay*1.35));scheduleWakeRestart(wakeRestartDelay);}else if(mode==='manual'&&wakeEnabled){scheduleWakeRestart(1200);}};
      wakeRestartDelay=900;recognition.start();
    }catch(err){listening=false;if(mode==='wake'){wakeRestartDelay=Math.min(8000,wakeRestartDelay*2);scheduleWakeRestart(wakeRestartDelay);}else showToast('No pude iniciar el micrófono. Revisá el permiso de Chrome.');}
  }
  function setupSpeech(){const SR=window.SpeechRecognition||window.webkitSpeechRecognition;const native=!!(window.JarvisNative&&typeof window.JarvisNative.startVoiceCommand==='function');if(!SR&&!native){$('voiceChip').textContent='VOZ NO DISPONIBLE';$('speechSupport').textContent='Este navegador no ofrece reconocimiento de voz. Podés usar el chat escrito.';$('micBtn').disabled=true;$('toggleWake').disabled=true;}else if(native&&!SR){$('speechSupport').textContent='Voz nativa de Android disponible. El dictado se activa al pulsar el micrófono y la palabra clave usa una notificación visible.';$('voiceChip').textContent='VOZ ANDROID DISPONIBLE';}else{$('speechSupport').textContent='Reconocimiento es-AR disponible. El motor puede usar Internet; la escucha continua depende del navegador.';$('voiceChip').textContent='VOZ DISPONIBLE';}if('speechSynthesis' in window){chooseVoice();speechSynthesis.onvoiceschanged=chooseVoice;}}
  $('micBtn').addEventListener('click',()=>{if(window.JarvisNative&&typeof window.JarvisNative.startVoiceCommand==='function'){if(nativeDictationActive){window.JarvisNative.stopWakeWord();nativeDictationActive=false;$('micBtn').classList.remove('listening');$('micBtn').textContent='🎙';showToast('Dictado detenido.');}else{const result=window.JarvisNative.startVoiceCommand();nativeDictationActive=true;$('micBtn').classList.add('listening');$('micBtn').textContent='■';if(result==='PERMISSION_REQUIRED')showToast('Concedé el permiso de micrófono para dictar.');else showToast('Hablá ahora. El dictado se detiene al reconocer tu frase.');}return;}if(!recognition||!listening){startRecognition('manual');}else{try{recognition.stop();}catch{}}});
  $('toggleWake').addEventListener('click',()=>{
    if(wakeEnabled){stopWakeWord('Desactivé la escucha por palabra clave.');return;}
    wakeEnabled=true;wakeAwaitingCommand=false;wakeRestartDelay=900;updateWakeUI();
    if(window.JarvisNative&&typeof window.JarvisNative.startWakeWord==='function'){try{const result=window.JarvisNative.startWakeWord();if(result==='STARTED'){nativeWake=true;showToast('Escucha nativa activada. Android mostrará una notificación mientras JARVIS escucha.');}else if(result==='PERMISSION_REQUIRED'){nativeWake=true;showToast('Concedé el permiso de micrófono para activar la palabra clave.');}else{nativeWake=false;wakeEnabled=false;updateWakeUI();showToast(result||'No se pudo iniciar la escucha nativa.');}}catch{nativeWake=false;wakeEnabled=false;updateWakeUI();showToast('No se pudo iniciar la escucha nativa.');}return;}
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){wakeEnabled=false;updateWakeUI();showToast('Este navegador no admite reconocimiento de voz.');return;}
    showToast('Escucha activada. Mantené JARVIS visible; el navegador puede detenerla.');startRecognition('wake');
  });
  window.addEventListener('pagehide',()=>{if(wakeEnabled&&!nativeWake)stopWakeWord();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&wakeEnabled&&!nativeWake){if(recognition){try{recognition.stop();}catch{}}}else if(!document.hidden&&wakeEnabled&&!nativeWake&&!listening){scheduleWakeRestart(1200);}});
  window.onJarvisNativeWakeResult=(transcript)=>{
    if(!transcript)return;const n=normalize(transcript);if(wakeEnabled&&(/\b(jarvis|yarvis)\b/.test(n)||wakeAwaitingCommand)){processWakeTranscript(transcript);}
  };
  window.onJarvisNativeWakeStatus=(active,message)=>{nativeWake=!!active;wakeEnabled=!!active;updateWakeUI();if(message)showToast(message);};
  window.onJarvisNativeVoiceStatus=(active,message)=>{nativeDictationActive=!!active;$('micBtn').classList.toggle('listening',nativeDictationActive);$('micBtn').textContent=nativeDictationActive?'■':'🎙';if(message)showToast(message);};
  window.onJarvisNativeDictationResult=(transcript)=>{nativeDictationActive=false;$('micBtn').classList.remove('listening');$('micBtn').textContent='🎙';if(transcript&&transcript.trim())sendMessage(transcript.trim());};
  $('testMic').addEventListener('click',()=>{goView('chat');if(window.JarvisNative&&typeof window.JarvisNative.startVoiceCommand==='function'){$('micBtn').click();}else startRecognition('manual');});
  $('addTimerBtn').addEventListener('click',()=>{const v=prompt('¿Cuántos minutos? (1 a 1440)');if(v===null)return;const n=Number(v);if(!Number.isInteger(n)||n<1||n>1440){showToast('Ingresá un número entre 1 y 1440.');return;}addTimer(n*60,`${n} minutos`);});
  $('chatForm').addEventListener('submit',e=>{e.preventDefault();sendMessage($('messageInput').value);});
  $('messageInput').addEventListener('input',e=>{e.target.style.height='auto';e.target.style.height=Math.min(120,e.target.scrollHeight)+'px';});
  $('messageInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('chatForm').requestSubmit();}});
  $('memoryForm').addEventListener('submit',e=>{e.preventDefault();const v=$('memoryInput').value.trim();if(!v)return;addMemory(v);$('memoryInput').value='';showToast('Recuerdo guardado y categorizado en este dispositivo.');});
  $('memorySearch').addEventListener('input',e=>renderMemory(e.target.value));
  document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>goView(b.dataset.view)));
  document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>goView(b.dataset.go)));
  function goView(v){document.querySelectorAll('.view').forEach(x=>x.classList.toggle('active',x.id===`view-${v}`));document.querySelectorAll('[data-view]').forEach(x=>x.classList.toggle('active',x.dataset.view===v));if(v==='memory')renderMemory();}
  document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>{const a=b.dataset.action;if(actionMap[a]){actionMap[a]('');const box=$('actionResult');if(box){box.textContent='';if(pendingAction){const p=document.createElement('div');p.className='action-card';const d=document.createElement('div');const strong=document.createElement('b');strong.textContent=pendingAction.label;const desc=document.createElement('p');desc.textContent=pendingAction.description;d.append(strong,desc);const link=document.createElement('a');link.href=pendingAction.url;link.target=pendingAction.url.startsWith('https:')?'_blank':'_self';link.rel='noopener noreferrer';link.textContent='Abrir';p.append(d,link);box.append(p);}}else renderPending();}}));
  $('toggleVoice').addEventListener('click',()=>{state.voice=!state.voice;persist();$('toggleVoice').textContent=state.voice?'Desactivar voz':'Activar voz';if(!state.voice&&'speechSynthesis' in window)speechSynthesis.cancel();showToast(state.voice?'Respuestas habladas activadas.':'Respuestas habladas desactivadas.');});$('toggleVoice').textContent=state.voice?'Desactivar voz':'Activar voz';$('testVoice').addEventListener('click',()=>speak('Hola. Soy LOLO JARVIS. La salida de voz está lista en español argentino.'));
  
  const nativeGeminiAI=!!(window.JarvisNative&&typeof window.JarvisNative.askGemini==='function');
  const geminiKeyPanel=$('geminiKeyPanel');
  const cloudAISetting=$('cloudAISetting');
  const webAccessPanel=$('webAccessPanel');
  if(nativeGeminiAI){
    if(geminiKeyPanel)geminiKeyPanel.hidden=false;
    if(cloudAISetting)cloudAISetting.hidden=true;
    if(webAccessPanel)webAccessPanel.hidden=true;
    const memoryNote=$('memoryAiNote');
    if(memoryNote)memoryNote.textContent='Los recuerdos seleccionados se agregan al mensaje y se envían a Google Gemini. Desactivá esta opción para no incluirlos.';
    state.aiEnabled=true;persist();
    refreshGeminiKeyStatus();
  }else{
    if(geminiKeyPanel)geminiKeyPanel.hidden=true;
  }
  function renderGeminiKeyStatus(raw){
    let d={};try{d=typeof raw==='string'?JSON.parse(raw):raw||{};}catch{}
    const status=$('geminiKeyStatus'),badge=$('geminiStatus');
    const configured=!!d.configured;
    nativeGeminiConfigured=configured;
    const statusPill=$('statusPill');if(statusPill)statusPill.textContent=configured?'● GEMINI ACTIVO':'● CONFIGURAR GEMINI';
    if(status)status.textContent=configured?'Hay una clave cifrada y guardada en este teléfono.':'Todavía no guardaste una clave Gemini.';
    if(badge)badge.textContent=configured?'Gemini configurado':'Gemini sin configurar';
    const save=$('saveGeminiKey'),remove=$('deleteGeminiKey');
    if(save)save.disabled=false;
    if(remove)remove.disabled=!configured;
  }
  function refreshGeminiKeyStatus(){
    if(!nativeGeminiAI)return;
    try{renderGeminiKeyStatus(window.JarvisNative.geminiKeyStatus());}
    catch{renderGeminiKeyStatus({configured:false});}
  }
  if(nativeGeminiAI){
    $('saveGeminiKey').addEventListener('click',()=>{
      const input=$('geminiApiKey');const key=input.value.trim();
      if(key.length<20||key.length>256){showToast('Pegá la clave completa que creaste en Google AI Studio.');return;}
      try{
        const result=window.JarvisNative.saveGeminiApiKey(key);
        if(result==='OK'){input.value='';refreshGeminiKeyStatus();showToast('Clave Gemini guardada de forma cifrada en este teléfono.');}
        else showToast(String(result).replace(/^ERROR:/,''));
      }catch(e){showToast(e.message||'No se pudo guardar la clave.');}
    });
    $('deleteGeminiKey').addEventListener('click',()=>{
      if(!confirm('¿Eliminar la clave Gemini guardada en este teléfono?'))return;
      try{const result=window.JarvisNative.deleteGeminiApiKey();if(result==='OK'){refreshGeminiKeyStatus();showToast('Clave Gemini eliminada.');}else showToast(String(result).replace(/^ERROR:/,''));}
      catch(e){showToast(e.message||'No se pudo eliminar la clave.');}
    });
  }
  $('testAI').addEventListener('click',async()=>{
    const b=$('testAI'),s=nativeGeminiAI?$('geminiStatus'):$('cloudAiStatus');
    b.disabled=true;b.textContent='Comprobando…';
    try{
      if(nativeGeminiAI){
        const test=await nativeAsk({messages:[{role:'user',content:'Respondé solamente: conexión con Gemini correcta.'}],memory:[]});
        s.textContent='Gemini conectado';showToast(test.text||'Gemini respondió correctamente.');
      }else{
        const r=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json','x-jarvis-access-code':sessionStorage.getItem('jarvis-access-code')||''},body:JSON.stringify({messages:[{role:'user',content:'Respondé solamente: conexión correcta.'}],memory:[]})});
        const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||`Error ${r.status}`);
        s.textContent='Servidor IA activo';showToast('El servidor de IA respondió correctamente.');
      }
    }catch(e){s.textContent=nativeGeminiAI?'Gemini no conectado':'Servidor no disponible';showToast(e.message||'No se pudo comprobar la IA.');}
    finally{b.disabled=false;b.textContent=nativeGeminiAI?'Probar conexión con Gemini':'Comprobar conexión';}
  });
  $('toggleAI').addEventListener('click',()=>{state.aiEnabled=!state.aiEnabled;persist();$('toggleAI').textContent=state.aiEnabled?'Desactivar IA web':'Activar IA web';$('cloudAiStatus').textContent=state.aiEnabled?'IA web habilitada':'IA web desactivada';showToast(state.aiEnabled?'La app web intentará usar el servidor configurado.':'La app volvió al modo local.');});
  $('toggleAI').textContent=state.aiEnabled?'Desactivar IA web':'Activar IA web';$('cloudAiStatus').textContent=state.aiEnabled?'IA web habilitada':'IA web desactivada';
  $('toggleMemoryAI').addEventListener('click',()=>{state.shareMemoryWithAI=!state.shareMemoryWithAI;persist();$('toggleMemoryAI').textContent=state.shareMemoryWithAI?'Usar recuerdos como contexto':'No usar recuerdos';showToast(nativeGeminiAI?(state.shareMemoryWithAI?'JARVIS enviará los recuerdos relevantes a Gemini.':'JARVIS no enviará recuerdos a Gemini.'):(state.shareMemoryWithAI?'Solo se enviarán recuerdos relevantes a la IA web.':'La memoria no se enviará a la IA web.'));});
  $('toggleMemoryAI').textContent=state.shareMemoryWithAI?'Usar recuerdos como contexto':'No usar recuerdos';

  const webAccessInput=$('serverAccessCode');
  const webAccessStatus=$('serverAccessStatus');
  if(webAccessInput&&webAccessStatus){const current=sessionStorage.getItem('jarvis-access-code')||'';if(current){webAccessStatus.textContent='Hay un código privado cargado solo durante esta sesión.';}}
  $('saveServerAccessCode').addEventListener('click',()=>{const value=webAccessInput.value.trim();if(value.length<20||value.length>256){showToast('El código debe tener entre 20 y 256 caracteres.');return;}sessionStorage.setItem('jarvis-access-code',value);webAccessInput.value='';webAccessStatus.textContent='Código guardado solo en esta sesión del navegador.';showToast('Código privado guardado para esta sesión.');});
  $('clearServerAccessCode').addEventListener('click',()=>{sessionStorage.removeItem('jarvis-access-code');webAccessInput.value='';webAccessStatus.textContent='No se guardó un código de acceso en esta sesión.';showToast('Código de acceso eliminado.');});
  function downloadJSON(name,obj){const blob=new Blob([JSON.stringify(obj,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
  $('exportMemory').addEventListener('click',()=>downloadJSON('lolo-jarvis-memoria.json',state.memories));
  $('exportChat').addEventListener('click',()=>downloadJSON('lolo-jarvis-conversacion.json',state.messages));
  $('clearData').addEventListener('click',()=>{if(!confirm('¿Borrar toda la memoria, conversación y temporizadores de este dispositivo? Esta acción no se puede deshacer.'))return;state=initial();persist();renderAll();showToast('Se borraron los datos locales.');});
  function renderAll(){renderChat();renderMemory();renderTimers();}
  function updateClock(){$('clock').textContent=new Date().toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'});}
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();pendingInstall=e;$('installBtn').hidden=false;});
  $('installBtn').addEventListener('click',async()=>{if(!pendingInstall){showToast('Usá el menú de Chrome y elegí “Instalar aplicación” o “Agregar a pantalla principal”.');return;}pendingInstall.prompt();await pendingInstall.userChoice;pendingInstall=null;$('installBtn').hidden=true;});
  if('serviceWorker' in navigator && location.protocol.startsWith('http') && !window.JarvisNative)navigator.serviceWorker.register('./sw.js').catch(()=>{});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkTimers();});
  window.addEventListener('focus',checkTimers);
  setupSpeech();updateWakeUI();renderAll();updateClock();setInterval(updateClock,10000);setInterval(checkTimers,1000);
  // La PWA solo puede vigilar temporizadores mientras se ejecuta; la app nativa agrega voz/Keystore, pero alarmas exactas requieren pruebas del dispositivo.
})();