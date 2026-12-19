(() => {
  const STORE_KEY = 'jimosen-question-review-v1';
  const AI_KEY = 'jimosen-approved-ai-questions-v1';
  const bank = window.QUESTION_BANK || [];
  const Merge = window.JimosenMerge;
  const $ = (id) => document.getElementById(id);
  const state = loadState();
  let lastAction = null;
  let editingId = null;
  let toastTimer;
  let shuffledOrder = [];

  function loadState(){
    let s;
    try { s = JSON.parse(localStorage.getItem(STORE_KEY)) || {reviews:{}, order:[]}; }
    catch { s = {reviews:{}, order:[]}; }
    if(!s.reviews || typeof s.reviews!=='object') s.reviews = {};
    // tombstones: {questionId: deletedAtIso} so that deletions can be synced to other devices.
    if(!s.tombstones || typeof s.tombstones!=='object') s.tombstones = {};
    return s;
  }
  function persist(){ localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  function nowIso(){ return new Date().toISOString(); }
  function notifyChanged(ids){
    if(ids.length) window.dispatchEvent(new CustomEvent('jimosen:reviews-changed',{detail:{ids}}));
  }
  function setReview(id, record){ state.reviews[id]=record; delete state.tombstones[id]; }
  function removeReview(id, at){ delete state.reviews[id]; state.tombstones[id]=at||nowIso(); }

  function findQuestion(id){ return bank.find(q=>q.id===id) || null; }
  // Adds an approved AI question (from another device / backup) to this device's bank.
  function ensureQuestion(q){
    if(!q || !q.id || !q.question || findQuestion(q.id)) return false;
    const entry={id:String(q.id),subject:q.subject||'',difficulty:q.difficulty||'',grade:q.grade||'',topic:q.topic||'',problem:q.problem||'',student:q.student||'',question:String(q.question),goal:q.goal||'',aiGenerated:true,approvedAt:q.approvedAt||nowIso()};
    let approved=[]; try{approved=JSON.parse(localStorage.getItem(AI_KEY))||[];}catch{}
    if(!approved.some(x=>x.id===entry.id)){approved.push(entry);localStorage.setItem(AI_KEY,JSON.stringify(approved));}
    bank.push(entry);
    if(Array.isArray(state.order)&&!state.order.includes(entry.id)) state.order.push(entry.id);
    return true;
  }

  function selectedQuestions(){
    const subject = $('subjectFilter').value;
    const difficulty = $('difficultyFilter').value;
    const rank = new Map((state.order||[]).map((id,i)=>[id,i]));
    return bank.filter(q => (subject==='all'||q.subject===subject) && (difficulty==='all'||q.difficulty===difficulty))
      .sort((a,b)=>(rank.get(a.id)??9999)-(rank.get(b.id)??9999));
  }
  function queue(){
    const list = selectedQuestions().filter(q => !state.reviews[q.id]);
    if(shuffledOrder.length){
      const rank = new Map(shuffledOrder.map((id,i)=>[id,i]));
      list.sort((a,b)=>(rank.get(a.id)??9999)-(rank.get(b.id)??9999));
    }
    return list;
  }
  function currentQuestion(){ return queue()[0] || null; }
  function updateStats(){
    const total = selectedQuestions().length;
    const judged = selectedQuestions().filter(q=>state.reviews[q.id]).length;
    const values = selectedQuestions().map(q=>state.reviews[q.id]).filter(Boolean);
    $('remainingCount').textContent = total-judged;
    $('goodCount').textContent = values.filter(r=>r.judgement==='適切').length;
    $('badCount').textContent = values.filter(r=>r.judgement==='不適切').length;
    $('reviseCount').textContent = values.filter(r=>r.judgement==='修正').length;
    const allJudged = bank.filter(q=>state.reviews[q.id]).length;
    const percent = bank.length ? Math.round(allJudged/bank.length*100) : 0;
    $('progressPercent').textContent = percent+'%';
    $('progressRing').style.setProperty('--p',percent);
    $('filterCaption').textContent = `${$('subjectFilter').value==='all'?'全教科':$('subjectFilter').value}・${$('difficultyFilter').value==='all'?'全難易度':$('difficultyFilter').value}｜${judged}/${total}件を評価済み`;
    $('undoButton').disabled = !lastAction;
  }
  function renderQuestion(){
    const q = currentQuestion();
    updateStats();
    if(!q){
      $('questionArea').classList.add('hidden'); $('judgementPanel').classList.add('hidden'); $('completePanel').classList.remove('hidden');
      return;
    }
    $('questionArea').classList.remove('hidden'); $('judgementPanel').classList.remove('hidden'); $('completePanel').classList.add('hidden');
    $('subjectTag').textContent=q.subject; $('difficultyTag').textContent=q.difficulty; $('gradeTag').textContent=q.grade; $('topicTag').textContent=q.topic;
    $('questionTitle').textContent='「'+q.question+'」'; $('problemText').textContent=q.problem; $('studentText').textContent=q.student; $('goalText').textContent=q.goal;
    const total = selectedQuestions().length; const done = selectedQuestions().filter(x=>state.reviews[x.id]).length;
    $('questionNumber').textContent=`QUESTION ${String(done+1).padStart(2,'0')} / ${total}`;
  }
  function refresh(){
    renderQuestion();
    if($('historyView').classList.contains('active')) renderHistory();
    if($('dataView').classList.contains('active')) renderData();
  }
  function showToast(msg){
    const el=$('toast'); el.textContent=msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),1700);
  }
  function judge(judgement){
    const q=currentQuestion(); if(!q) return;
    const previous=state.reviews[q.id]||null;
    const t=nowIso();
    setReview(q.id,{judgement,reason:'',note:'',revisedQuestion:'',timestamp:t,updatedAt:t});
    lastAction={id:q.id,previous,created:!previous};
    persist(); renderQuestion(); notifyChanged([q.id]);
    showToast(`${q.subject}・${q.topic}：${judgement} として保存`);
  }
  function undo(){
    if(!lastAction) return;
    const id=lastAction.id;
    if(lastAction.previous) setReview(id,{...lastAction.previous,updatedAt:nowIso()}); else removeReview(id);
    persist(); lastAction=null; renderQuestion(); notifyChanged([id]); showToast('直前の判定を取り消しました');
  }
  function showView(viewId){
    document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===viewId));
    document.querySelectorAll('.nav-button').forEach(b=>b.classList.toggle('active',b.dataset.view===viewId));
    if(viewId==='historyView') renderHistory();
    if(viewId==='dataView') renderData();
    window.scrollTo({top:0,behavior:'smooth'});
  }
  function renderHistory(){
    const filter=$('historyFilter').value, search=$('historySearch').value.trim().toLowerCase();
    const rows=bank.filter(q=>{
      const r=state.reviews[q.id]; if(!r) return false;
      if(filter!=='all'&&r.judgement!==filter) return false;
      return !search || [q.subject,q.topic,q.question,q.problem,q.student].join(' ').toLowerCase().includes(search);
    }).sort((a,b)=>(state.reviews[b.id]?.timestamp||'').localeCompare(state.reviews[a.id]?.timestamp||''));
    $('historyList').innerHTML=''; $('emptyHistory').classList.toggle('hidden',rows.length!==0);
    rows.forEach(q=>{
      const r=state.reviews[q.id];
      const el=document.createElement('article'); el.className='history-item';
      const top=document.createElement('div'); top.className='history-top';
      const labels=document.createElement('div'); labels.className='history-labels';
      const subj=document.createElement('span'); subj.className='tag subject-tag'; subj.textContent=q.subject;
      const diff=document.createElement('span'); diff.className='tag'; diff.textContent=q.difficulty;
      const status=document.createElement('span'); status.className='status-pill status-'+r.judgement; status.textContent=r.judgement;
      labels.append(subj,diff,status); top.append(labels);
      const title=document.createElement('h3'); title.textContent='「'+q.question+'」';
      const meta=document.createElement('p'); meta.textContent=`${q.grade}｜${q.topic}｜${new Date(r.timestamp).toLocaleString('ja-JP')}`;
      el.append(top,title,meta);
      if(r.reason||r.note||r.revisedQuestion){
        const detail=document.createElement('div'); detail.className='history-detail';
        detail.textContent=[r.reason?'理由：'+r.reason:'',r.note?'メモ：'+r.note:'',r.revisedQuestion?'修正案：'+r.revisedQuestion:''].filter(Boolean).join('\n'); el.append(detail);
      }
      const edit=document.createElement('button'); edit.className='history-edit'; edit.textContent='理由・修正案を追加 / 編集'; edit.addEventListener('click',()=>openDetail(q.id)); el.append(edit);
      $('historyList').append(el);
    });
  }
  function openDetail(id){
    const q=findQuestion(id),r=state.reviews[id]; if(!q||!r)return;
    editingId=id; $('modalQuestion').textContent=`${q.subject}・${q.topic}｜${r.judgement}\n${q.question}`;
    $('reasonSelect').value=r.reason||''; $('reasonNote').value=r.note||''; $('revisedQuestion').value=r.revisedQuestion||'';
    $('detailModal').classList.remove('hidden');
  }
  function closeDetail(){ $('detailModal').classList.add('hidden'); editingId=null; }
  function saveDetail(){
    if(!editingId)return;
    const id=editingId, r=state.reviews[id];
    r.reason=$('reasonSelect').value; r.note=$('reasonNote').value.trim(); r.revisedQuestion=$('revisedQuestion').value.trim(); r.updatedAt=nowIso();
    persist(); closeDetail(); renderHistory(); notifyChanged([id]); showToast('評価の詳細を保存しました');
  }
  function renderData(){
    const vals=Object.values(state.reviews);
    const count=(s)=>vals.filter(v=>v.judgement===s).length;
    $('dataSummary').innerHTML='';
    [['評価済み',vals.length],['適切',count('適切')],['不適切',count('不適切')],['修正・保留',count('修正')+count('保留')]].forEach(([label,num])=>{
      const div=document.createElement('div');div.className='summary-tile';const strong=document.createElement('strong');strong.textContent=num;const span=document.createElement('span');span.textContent=label;div.append(strong,span);$('dataSummary').append(div);
    });
  }
  function download(name,content,type){
    const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);
  }
  function exportJson(){
    const payload={schema_version:2,project:'JIMOSEN Question Review Lab',exported_at:nowIso(),total_questions:bank.length,questions:bank,reviews:state.reviews};
    download(`jimosen-question-reviews-${nowIso().slice(0,10)}.json`,JSON.stringify(payload,null,2),'application/json');
    showToast('JSONを書き出しました');
  }
  function csvCell(v){return '"'+String(v??'').replace(/"/g,'""')+'"';}
  function exportCsv(){
    const cols=['id','subject','difficulty','grade','topic','problem','student','question','goal','judgement','reason','note','revisedQuestion','timestamp','updatedAt'];
    const rows=[cols.join(',')];
    bank.filter(q=>state.reviews[q.id]).forEach(q=>{const r=state.reviews[q.id];const obj={...q,...r};rows.push(cols.map(c=>csvCell(obj[c])).join(','));});
    download(`jimosen-question-reviews-${nowIso().slice(0,10)}.csv`,'\uFEFF'+rows.join('\r\n'),'text/csv;charset=utf-8');showToast('CSVを書き出しました');
  }

  // ---- Merge preview (shared by JSON import and the cloud migration) ----
  const mergeRows=(inc,base)=>[
    ['added','新規追加',`${base}にまだない評価を追加します`],
    ['identical','重複（同一内容）','すでに同じ内容があるため何もしません'],
    ['incomingNewer',`内容が異なり、${inc}が新しい`,'チェックを入れた場合のみ上書きします'],
    ['baseNewer',`内容が異なり、${base}が新しい`,`${base}を残します`],
    ['unknown','対象の質問が見つからない','読み込みません'],
    ['invalid','形式が正しくない','読み込みません'],
  ];
  function openMergePreview({title,description,preview,incoming,confirmLabel,sides}){
    const side=sides||{incoming:'読み込むJSON',base:'この端末'};
    return new Promise(resolve=>{
      $('mergeTitle').textContent=title; $('mergeDescription').textContent=description;
      const box=$('mergeCounts'); box.innerHTML='';
      mergeRows(side.incoming,side.base).forEach(([key,label,help])=>{
        const n=preview[key].length; if(!n&&(key==='unknown'||key==='invalid'))return;
        const row=document.createElement('div');row.className='merge-row'+(n?'':' is-zero');
        const strong=document.createElement('strong');strong.textContent=n+'件';
        const span=document.createElement('span');span.textContent=label;
        const small=document.createElement('small');small.textContent=help;
        row.append(strong,span,small);box.append(row);
      });
      const list=$('mergeList'); list.innerHTML='';
      const show=[...preview.added.map(id=>['新規',id]),...preview.incomingNewer.map(id=>['上書き候補',id]),...preview.baseNewer.map(id=>['既存を保持',id])];
      show.slice(0,80).forEach(([kind,id])=>{
        const q=findQuestion(id)||incoming.questions?.[id]; const r=incoming.reviews[id];
        const li=document.createElement('li'); li.textContent=`［${kind}］${q?q.subject+'・'+q.topic:id}：${r.judgement}${r.reason?'（'+r.reason+'）':''}`; list.append(li);
      });
      if(show.length>80){const li=document.createElement('li');li.textContent=`ほか${show.length-80}件`;list.append(li);}
      $('mergeDetails').classList.toggle('hidden',!show.length);
      const ow=$('mergeOverwrite'); ow.checked=false; $('mergeOverwriteRow').classList.toggle('hidden',!preview.incomingNewer.length);
      $('mergeOverwriteText').textContent=`内容が異なり${side.incoming}が新しい${preview.incomingNewer.length}件も上書きする`;
      const ok=$('mergeConfirm'); ok.textContent=confirmLabel;
      const update=()=>{ const n=preview.added.length+(ow.checked?preview.incomingNewer.length:0); ok.disabled=!n; $('mergeNothing').classList.toggle('hidden',!!n); };
      ow.onchange=update; update();
      $('mergeModal').classList.remove('hidden');
      const done=(v)=>{ $('mergeModal').classList.add('hidden'); ok.onclick=null; $('mergeCancel').onclick=null; resolve(v); };
      ok.onclick=()=>done({confirmed:true,overwrite:ow.checked});
      $('mergeCancel').onclick=()=>done({confirmed:false});
    });
  }
  function mergeSummaryText(p,applied){
    return `追加${applied.added}件・更新${applied.updated}件・重複${p.identical.length}件・既存を保持${p.baseNewer.length+(applied.skippedNewer||0)}件`+(p.unknown.length+p.invalid.length?`・対象外${p.unknown.length+p.invalid.length}件`:'');
  }
  // Applies the selected incoming reviews locally. Returns the ids that changed.
  function applyIncoming(incomingReviews,preview,overwrite){
    const ids=[...preview.added,...(overwrite?preview.incomingNewer:[])];
    ids.forEach(id=>setReview(id,Merge.normalize(incomingReviews[id])));
    return ids;
  }

  async function importJson(file){
    const input=$('importFile');
    try{
      let parsed;
      try{ parsed=JSON.parse(await file.text()); }catch{ showToast('JSONを読み込めませんでした'); return; }
      if(!parsed||typeof parsed.reviews!=='object'||Array.isArray(parsed.reviews)){ showToast('評価データが含まれていないJSONです'); return; }
      const cloud=window.JimosenCloud;
      const linked=!!(cloud&&cloud.isLinked());
      if(linked){
        try{ await cloud.pullNow(); }
        catch{ showToast('クラウドと通信できないため、読み込みを中止しました'); return; }
      }
      // Question definitions in the backup (lets approved AI questions travel with their reviews).
      const defs={}; (Array.isArray(parsed.questions)?parsed.questions:[]).forEach(q=>{ if(q&&q.id) defs[q.id]=q; });
      const isKnown=id=>!!findQuestion(id)||!!(defs[id]&&defs[id].question);
      const preview=Merge.classify(parsed.reviews,state.reviews,state.tombstones,isKnown);
      const choice=await openMergePreview({
        title:'バックアップの読み込み内容を確認',
        description:`${file.name}｜評価${Object.keys(parsed.reviews).length}件。`+(linked?'確定するとクラウドにも保存されます。元のJSONはクラウドにバックアップとして保管します。':'この端末に保存されます。'),
        preview,incoming:{reviews:parsed.reviews,questions:defs},confirmLabel:'読み込む'
      });
      if(!choice.confirmed){ showToast('読み込みを中止しました'); return; }
      const selected=[...preview.added,...(choice.overwrite?preview.incomingNewer:[])];
      let importId=null;
      if(linked){
        try{ importId=await cloud.backupImport({kind:'json_import',fileName:file.name,raw:parsed,preview}); }
        catch{ showToast('元JSONのバックアップに失敗したため、読み込みを中止しました'); return; }
      }
      selected.forEach(id=>{ if(!findQuestion(id)&&defs[id]) ensureQuestion(defs[id]); });
      const changed=applyIncoming(parsed.reviews,preview,choice.overwrite);
      persist(); refresh();
      const applied={added:preview.added.length,updated:choice.overwrite?preview.incomingNewer.length:0,skippedNewer:choice.overwrite?0:preview.incomingNewer.length};
      let msg='読み込み完了：'+mergeSummaryText(preview,applied);
      if(linked&&changed.length){
        try{ const res=await cloud.pushIds(changed,'json_import',importId); msg+=`\nクラウド：追加${res.inserted}・更新${res.updated}・同一${res.unchanged}・クラウド側が新しい${res.kept_cloud}`; }
        catch{ notifyChanged(changed); msg+='\nクラウドへの保存は未完了です（自動で再送します）'; }
      }
      showResult(msg);
    } finally { input.value=''; }
  }
  function showResult(text){ $('resultText').textContent=text; $('resultModal').classList.remove('hidden'); }
  function shuffle(){
    shuffledOrder=selectedQuestions().filter(q=>!state.reviews[q.id]).map(q=>q.id);
    for(let i=shuffledOrder.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffledOrder[i],shuffledOrder[j]]=[shuffledOrder[j],shuffledOrder[i]];}
    renderQuestion();showToast('未評価の質問をシャッフルしました');
  }

  document.querySelectorAll('.judge-btn').forEach(b=>b.addEventListener('click',()=>judge(b.dataset.judgement)));
  document.querySelectorAll('.nav-button').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.view)));
  $('subjectFilter').addEventListener('change',()=>{shuffledOrder=[];renderQuestion();});
  $('difficultyFilter').addEventListener('change',()=>{shuffledOrder=[];renderQuestion();});
  $('clearFilters').addEventListener('click',()=>{$('subjectFilter').value='all';$('difficultyFilter').value='all';shuffledOrder=[];renderQuestion();});
  $('undoButton').addEventListener('click',undo); $('randomButton').addEventListener('click',shuffle);
  $('historyFilter').addEventListener('change',renderHistory); $('historySearch').addEventListener('input',renderHistory);
  $('closeModal').addEventListener('click',closeDetail); $('saveDetails').addEventListener('click',saveDetail);
  $('detailModal').addEventListener('click',e=>{if(e.target.dataset.close)closeDetail();});
  $('deleteReview').addEventListener('click',()=>{if(!editingId)return;const id=editingId;removeReview(id);persist();closeDetail();renderHistory();renderData();renderQuestion();notifyChanged([id]);showToast('判定を削除しました');});
  $('exportTop').addEventListener('click',exportJson);$('exportJson').addEventListener('click',exportJson);$('exportCsv').addEventListener('click',exportCsv);
  $('importFile').addEventListener('change',e=>{if(e.target.files[0])importJson(e.target.files[0]);});
  $('showHistoryFromComplete').addEventListener('click',()=>showView('historyView'));
  $('helpTop').addEventListener('click',()=>$('helpModal').classList.remove('hidden'));
  document.querySelectorAll('.close-help').forEach(b=>b.addEventListener('click',()=>$('helpModal').classList.add('hidden')));
  $('helpModal').addEventListener('click',e=>{if(e.target.dataset.close)$('helpModal').classList.add('hidden');});
  $('resultClose').addEventListener('click',()=>$('resultModal').classList.add('hidden'));

  // Initialize storage for stable question ordering, without storing judgments until the user makes them.
  if(!Array.isArray(state.order)||state.order.length!==bank.length){
    const known=new Set(Array.isArray(state.order)?state.order:[]);
    const kept=(Array.isArray(state.order)?state.order:[]).filter(id=>findQuestion(id));
    const fresh=bank.map(q=>q.id).filter(id=>!known.has(id));
    for(let i=fresh.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[fresh[i],fresh[j]]=[fresh[j],fresh[i]];}
    state.order=kept.concat(fresh);
    persist();
  }

  // Small API used by cloud-sync.js. Local-only behaviour is unchanged when it is absent.
  window.JimosenApp={
    getState:()=>state,
    findQuestion, ensureQuestion, persist, refresh, showToast, showResult, openMergePreview, showView,
    // changes: [{id, review|null, deletedAt?}] coming from the cloud
    applyRemote(changes){
      changes.forEach(c=>{ if(c.review) setReview(c.id,c.review); else removeReview(c.id,c.deletedAt); });
      if(changes.length){ persist(); refresh(); }
    },
    // Full local copy kept before the first cloud link (never deleted automatically).
    snapshotLocal(){ const key=STORE_KEY+'-backup-'+nowIso().slice(0,10); if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(state)); return key; },
  };

  renderQuestion();
  if('serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost')) navigator.serviceWorker.register('./service-worker.js').catch(()=>{});
})();
