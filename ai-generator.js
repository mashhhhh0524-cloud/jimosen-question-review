(() => {
const KEY="jimosen-approved-ai-questions-v1", $=id=>document.getElementById(id);
const read=()=>{try{return JSON.parse(localStorage.getItem(KEY))||[]}catch{return[]}};
if(Array.isArray(window.QUESTION_BANK))read().forEach(q=>{if(!window.QUESTION_BANK.some(x=>x.id===q.id))window.QUESTION_BANK.push(q)});
let candidates=[];
const status=(m,e=false)=>{$("aiStatus").textContent=m;$("aiStatus").classList.toggle("error",e)};
const esc=v=>String(v||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function render(){const root=$("aiCandidates");root.innerHTML="";if(!candidates.length){root.innerHTML='<div class="empty-state"><strong>質問案はありません</strong><span>条件を指定して生成してください。</span></div>';return}
candidates.forEach((item,i)=>{const card=document.createElement("article");card.className="ai-candidate";card.innerHTML=`<div class="candidate-meta">AI候補 ${i+1} ・ ${esc(item.grade)}／${esc(item.subject)}／${esc(item.topic)}／${esc(item.difficulty)}</div><label>質問文</label><textarea rows="3" maxlength="500">${esc(item.question)}</textarea><p><b>狙い：</b>${esc(item.rationale)}</p><p><b>引き出したい思考：</b>${esc(item.targetThinking)}</p><p><b>理解の手がかり：</b>${esc(item.evidence)}</p><div class="candidate-actions"><button class="primary-button">承認して質問バンクへ</button><button class="secondary-button">却下</button></div>`;
card.querySelector("textarea").addEventListener("input",e=>item.question=e.target.value);
card.querySelector(".primary-button").addEventListener("click",()=>approve(item));
card.querySelector(".secondary-button").addEventListener("click",()=>{candidates.splice(i,1);render();status("候補を却下しました。")});root.append(card)})}
function approve(item){if(!item.question.trim())return status("質問文を入力してください。",true);
const approved=read();approved.push({id:"AI-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,7),subject:item.subject,difficulty:item.difficulty,grade:item.grade,topic:item.topic,problem:item.context||"AI生成時に指定された学習内容",student:item.understanding,question:item.question.trim(),goal:item.rationale,aiGenerated:true,approvedAt:new Date().toISOString()});
localStorage.setItem(KEY,JSON.stringify(approved));candidates=candidates.filter(x=>x!==item);status("承認しました。質問評価画面に反映するため再読み込みします。");render();setTimeout(()=>location.reload(),700)}
$("aiGenerateForm").addEventListener("submit",async e=>{e.preventDefault();const btn=$("aiGenerateButton");btn.disabled=true;btn.textContent="生成中…";status("Geminiに質問案を依頼しています。");
const input={subject:$("aiSubject").value,grade:$("aiGrade").value,topic:$("aiTopic").value.trim(),difficulty:$("aiDifficulty").value,understanding:$("aiUnderstanding").value,objective:$("aiObjective").value,context:$("aiContext").value.trim(),count:Number($("aiCount").value)};
try{const r=await fetch("/api/generate-questions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});const data=await r.json();if(!r.ok)throw new Error(data.error||"生成できませんでした。");candidates=data.candidates.map(x=>({...x,...input}));status(candidates.length+"件の質問案を生成しました。内容を確認してください。");render()}catch(err){status(err.message||"通信エラーが発生しました。",true)}finally{btn.disabled=false;btn.textContent="Geminiで質問案を生成"}});
render();
})();