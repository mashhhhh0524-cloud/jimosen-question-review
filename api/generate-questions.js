const SUBJECTS=["数学","英語","国語","理科","社会"],GRADES=["小学生","中学生","高校生"],DIFF=["基礎","標準","発展"],LEVELS=["基礎が不安","手順はできるが理由が曖昧","自力で説明できる","まだ分からない・初回診断"],OBJECTIVES=["考え方・理由を説明させる","自分で答えを確かめさせる","別の問題への応用を促す","つまずきの原因を見つける","興味・疑問を引き出す"];
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
function send(res,status,body){res.statusCode=status;res.setHeader("Content-Type","application/json; charset=utf-8");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body))}
module.exports=async(req,res)=>{
if(req.method!=="POST")return send(res,405,{error:"POSTで送信してください。"});
if(!process.env.GEMINI_API_KEY)return send(res,503,{error:"Vercel Preview環境にGEMINI_API_KEYが設定されていません。"});
let b=req.body;if(typeof b==="string"){try{b=JSON.parse(b)}catch{return send(res,400,{error:"リクエスト形式が正しくありません。"})}}
if(!b||typeof b!=="object")return send(res,400,{error:"入力内容を確認してください。"});
const subject=clean(b.subject,10),grade=clean(b.grade,10),topic=clean(b.topic,100),difficulty=clean(b.difficulty,10),understanding=clean(b.understanding,40),objective=clean(b.objective,50),context=clean(b.context,1200),count=Number(b.count);
if(!SUBJECTS.includes(subject)||!GRADES.includes(grade)||!topic||!DIFF.includes(difficulty)||!LEVELS.includes(understanding)||!OBJECTIVES.includes(objective)||!Number.isInteger(count)||count<1||count>5)return send(res,400,{error:"入力条件を確認してください。"});
const model=clean(process.env.GEMINI_MODEL,80)||"gemini-2.5-flash";
const prompt=`あなたはジモセンの家庭教師向け質問設計アシスタントです。以下の条件で日本語の質問案を${count}件作成してください。
教科: ${subject}／学年: ${grade}／単元: ${topic}／難易度: ${difficulty}
理解状況: ${understanding}／目的: ${objective}／問題文・補足: ${context||"指定なし"}
ジモセンの基準: 理由・根拠・自己検証・応用を引き出す。初回診断では理解度を決めつけない。理解が高い場合は手順の言い換えを避ける。一つの質問に要求を詰め込みすぎない。答えを質問文に含めず、問題文にない事実を作らない。各候補に質問文、狙い、引き出したい思考、理解の手がかりを含める。`;
try{const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent",{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":process.env.GEMINI_API_KEY},body:JSON.stringify({contents:[{role:"user",parts:[{text:prompt}]}],generationConfig:{temperature:.7,responseMimeType:"application/json",responseSchema:{type:"OBJECT",properties:{candidates:{type:"ARRAY",items:{type:"OBJECT",properties:{question:{type:"STRING"},rationale:{type:"STRING"},targetThinking:{type:"STRING"},evidence:{type:"STRING"}},required:["question","rationale","targetThinking","evidence"]}}},required:["candidates"]}}})});
const data=await r.json();if(!r.ok)return send(res,r.status===429?429:502,{error:r.status===429?"Gemini APIの利用上限に達しました。時間をおいて再試行してください。":"Gemini APIとの通信に失敗しました。APIキー・モデル・利用状況を確認してください。"});
const raw=data.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("");if(!raw)return send(res,502,{error:"Geminiから質問案を取得できませんでした。"});
const parsed=JSON.parse(raw),items=Array.isArray(parsed.candidates)?parsed.candidates.slice(0,count).map(x=>({question:clean(x.question,500),rationale:clean(x.rationale,500),targetThinking:clean(x.targetThinking,500),evidence:clean(x.evidence,500)})).filter(x=>x.question):[];
if(!items.length)return send(res,502,{error:"有効な質問案がありませんでした。条件を変えてください。"});return send(res,200,{candidates:items,model});
}catch(e){return send(res,502,{error:"生成中にエラーが発生しました。時間をおいて再試行してください。"})}
};