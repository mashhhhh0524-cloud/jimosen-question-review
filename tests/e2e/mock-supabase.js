// In-memory stand-in for supabase-js, mirroring sync_reviews() semantics. Shared "server" lives in localStorage of a fixed key? No: use window.opener-less shared store via BroadcastChannel is complex;
// tests pass the server state in/out explicitly through window.__SERVER (seeded by the test before load).
(function(){
  const S=window.__SERVER||(window.__SERVER={rows:{},imports:[],user:{id:'u-matt',email:'matt@example.com'},session:false,calls:[]});
  const save=()=>{ try{ window.__saveServer&&window.__saveServer(JSON.stringify(S)); }catch{} };
  function same(c,i){return c.judgement===i.judgement&&c.reason===(i.reason||'')&&c.note===(i.note||'')&&c.revised_question===(i.revised_question||'')&&(!c.deleted_at)===(!i.deleted);}
  function rpc(name,{items,p_source}){
    if(window.__FAIL_RPC) return Promise.resolve({data:null,error:{message:'Failed to fetch'}});
    S.calls.push({name,n:items.length,p_source});
    const counts={inserted:0,updated:0,unchanged:0,kept_cloud:0};
    for(const it of items){
      if(!['適切','不適切','修正','保留'].includes(it.judgement)) return Promise.resolve({data:null,error:{message:'check constraint'}});
      const cur=S.rows[it.question_id]; const row={question_id:it.question_id,judgement:it.judgement,reason:it.reason||'',note:it.note||'',revised_question:it.revised_question||'',reviewed_at:it.reviewed_at,updated_at:it.updated_at,deleted_at:it.deleted?it.updated_at:null,question_snapshot:it.question_snapshot??(cur&&cur.question_snapshot)??null,source:p_source};
      if(!cur){S.rows[it.question_id]=row;counts.inserted++;}
      else if(same(cur,it))counts.unchanged++;
      else if(cur.updated_at>=it.updated_at)counts.kept_cloud++;
      else {S.rows[it.question_id]=row;counts.updated++;}
    }
    save(); return Promise.resolve({data:{counts},error:null});
  }
  function from(table){
    const q={_t:table,_f:{},select(){return q},eq(k,v){q._f[k]=v;return q},order(){return q},
      range(a,b){ const rows=Object.values(S.rows).sort((x,y)=>x.question_id<y.question_id?-1:1).slice(a,b+1); return Promise.resolve({data:JSON.parse(JSON.stringify(rows)),error:null}); },
      insert(obj){ const rec={id:'imp-'+(S.imports.length+1),...obj}; S.imports.push(rec); save(); return {select(){return {single(){return Promise.resolve({data:{id:rec.id},error:null})}}}} },
      update(patch){ return {eq(k,v){ const r=S.imports.find(x=>x.id===v); if(r)Object.assign(r,patch); save(); return Promise.resolve({error:null}); }} } };
    return q;
  }
  window.supabase={createClient(){ return {
    rpc, from,
    auth:{
      getSession(){return Promise.resolve({data:{session:localStorage.getItem('mock-session')?{user:S.user}:null}})},
      onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}},
      signInWithOtp({email}){ S.otpFor=email; return Promise.resolve({error:null}); },
      verifyOtp({email,token}){ if(token!=='123456')return Promise.resolve({data:{},error:{message:'Token has expired or is invalid'}}); localStorage.setItem('mock-session','1'); return Promise.resolve({data:{user:S.user},error:null}); },
      signOut(){localStorage.removeItem('mock-session');return Promise.resolve({error:null})},
    }}; }};
})();
