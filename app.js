(() => {
  const STORE_KEY = 'jimosen-question-review-v1';
  const bank = window.QUESTION_BANK || [];
  const $ = (id) => document.getElementById(id);
  const state = loadState();
  let lastAction = null;
  let editingId = null;
  let toastTimer;
  let shuffledOrder = [];

  function loadState(){
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {reviews:{}, order:[]}; }
    catch { return {reviews:{}, order:[]}; }
  }
  function persist(){ localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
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
    const percent = Math.round(allJudged/bank.length*100);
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
  function showToast(msg){
    const el=$('toast'); el.textContent=msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),1700);
  }
  function judge(judgement){
    const q=currentQuestion(); if(!q) return;
    const previous=state.reviews[q.id]||null;
    state.reviews[q.id]={judgement,reason:'',note:'',revisedQuestion:'',timestamp:new Date().toISOString()};
    lastAction={id:q.id,previous,created:!previous};
    persist(); renderQuestion();
    showToast(`${q.subject}・${q.topic}：${judgement} として保存`);
  }
  function undo(){
    if(!lastAction) return;
    if(lastAction.previous) state.reviews[lastAction.id]=lastAction.previous; else delete state.reviews[lastAction.id];
    persist(); lastAction=null; renderQuestion(); showToast('直前の判定を取り消しました');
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
    const q=bank.find(x=>x.id===id),r=state.reviews[id]; if(!q||!r)return;
    editingId=id; $('modalQuestion').textContent=`${q.subject}・${q.topic}｜${r.judgement}\n${q.question}`;
    $('reasonSelect').value=r.reason||''; $('reasonNote').value=r.note||''; $('revisedQuestion').value=r.revisedQuestion||'';
    $('detailModal').classList.remove('hidden');
  }
  function closeDetail(){ $('detailModal').classList.add('hidden'); editingId=null; }
  function saveDetail(){
    if(!editingId)return;
    const r=state.reviews[editingId]; r.reason=$('reasonSelect').value; r.note=$('reasonNote').value.trim(); r.revisedQuestion=$('revisedQuestion').value.trim();
    persist(); closeDetail(); renderHistory(); showToast('評価の詳細を保存しました');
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
    const payload={schema_version:1,project:'JIMOSEN Question Review Lab',exported_at:new Date().toISOString(),total_questions:bank.length,questions:bank,reviews:state.reviews};
    download(`jimosen-question-reviews-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(payload,null,2),'application/json');
    showToast('JSONを書き出しました');
  }
  function csvCell(v){return '"'+String(v??'').replace(/"/g,'""')+'"';}
  function exportCsv(){
    const cols=['id','subject','difficulty','grade','topic','problem','student','question','goal','judgement','reason','note','revisedQuestion','timestamp'];
    const rows=[cols.join(',')];
    bank.filter(q=>state.reviews[q.id]).forEach(q=>{const r=state.reviews[q.id];const obj={...q,...r};rows.push(cols.map(c=>csvCell(obj[c])).join(','));});
    download(`jimosen-question-reviews-${new Date().toISOString().slice(0,10)}.csv`,'\uFEFF'+rows.join('\r\n'),'text/csv;charset=utf-8');showToast('CSVを書き出しました');
  }
  async function importJson(file){
    try{
      const parsed=JSON.parse(await file.text());const incoming=parsed.reviews||{};let added=0,updated=0;
      for(const [id,r] of Object.entries(incoming)){
        if(!bank.some(q=>q.id===id))continue;
        if(state.reviews[id])updated++;else added++;
        state.reviews[id]=r;
      }
      persist();renderData();renderQuestion();showToast(`読み込み完了：新規${added}件・更新${updated}件`);
    }catch{showToast('JSONを読み込めませんでした');}
    $('importFile').value='';
  }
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
  $('deleteReview').addEventListener('click',()=>{if(!editingId)return;delete state.reviews[editingId];persist();closeDetail();renderHistory();renderData();renderQuestion();showToast('判定を削除しました');});
  $('exportTop').addEventListener('click',exportJson);$('exportJson').addEventListener('click',exportJson);$('exportCsv').addEventListener('click',exportCsv);
  $('importFile').addEventListener('change',e=>{if(e.target.files[0])importJson(e.target.files[0]);});
  $('showHistoryFromComplete').addEventListener('click',()=>showView('historyView'));
  $('helpTop').addEventListener('click',()=>$('helpModal').classList.remove('hidden'));
  document.querySelectorAll('.close-help').forEach(b=>b.addEventListener('click',()=>$('helpModal').classList.add('hidden')));
  $('helpModal').addEventListener('click',e=>{if(e.target.dataset.close)$('helpModal').classList.add('hidden');});

  // Initialize storage for stable question ordering, without storing judgments until the user makes them.
  if(!Array.isArray(state.order)||state.order.length!==bank.length){
    state.order=bank.map(q=>q.id);
    for(let i=state.order.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[state.order[i],state.order[j]]=[state.order[j],state.order[i]];}
    persist();
  }
  renderQuestion();
  if('serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost')) navigator.serviceWorker.register('./service-worker.js').catch(()=>{});
})();
