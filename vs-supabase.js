/* Vision Swim: Supabase adapter. Gives the app the same small db/user API it used inside Claude. */
(function(){
  const C=window.VS_CONFIG||{};const sb=window.supabase.createClient(C.url,C.anonKey,{auth:{persistSession:true,autoRefreshToken:true}});
  let session=null,isCoach=false;const subs={},maps={};let chan=null;
  const $=s=>document.querySelector(s);
  function showLogin(resolve){
    const el=document.createElement('div');el.id='vslogin';el.innerHTML=`<div class="vsl-card"><img src="logo.png" alt="" class="vsl-logo"><h1>Vision Swim</h1>
      <div class="vsl-tabs" role="tablist"><button type="button" data-m="in" aria-pressed="true">Sign in</button><button type="button" data-m="up" aria-pressed="false">Create account</button></div>
      <form id="vslf"><label class="vsl-name" hidden>Your name<input name="name" autocomplete="name" placeholder="Jane Babenko"></label>
      <label>Email<input name="email" type="email" required autocomplete="email" placeholder="The email the team has on file"></label>
      <label>Password<input name="pw" type="password" required minlength="6" autocomplete="current-password"></label>
      <p class="vsl-msg" id="vslmsg" role="status"></p><button class="vsl-go" id="vslgo">Sign in</button></form>
      <button type="button" class="vsl-link" id="vslforgot">Forgot password?</button></div>`;
    document.body.appendChild(el);let mode='in';const msg=t=>{$('#vslmsg').textContent=t};
    el.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>{mode=b.dataset.m;el.querySelectorAll('[data-m]').forEach(x=>x.setAttribute('aria-pressed',x===b));
      el.querySelector('.vsl-name').hidden=mode!=='up';$('#vslgo').textContent=mode==='up'?'Create account':'Sign in';el.querySelector('[name=pw]').autocomplete=mode==='up'?'new-password':'current-password';msg('')});
    $('#vslforgot').onclick=async()=>{const e=el.querySelector('[name=email]').value.trim();if(!e)return msg('Type your email first, then tap Forgot password.');
      const {error}=await sb.auth.resetPasswordForEmail(e,{redirectTo:location.origin+location.pathname});msg(error?error.message:'Check your email for a link to set a new password.')};
    $('#vslf').onsubmit=async ev=>{ev.preventDefault();const f=Object.fromEntries(new FormData(ev.target));const email=f.email.trim().toLowerCase();$('#vslgo').disabled=true;msg('');
      try{
        if(mode==='up'){const {data:ok}=await sb.rpc('email_on_roster',{e:email});
          if(!ok){msg("That email isn't on the team list yet. Use the email the team has on file, or ask your coach to add it.");return}
          const {data,error}=await sb.auth.signUp({email,password:f.pw,options:{data:{name:(f.name||'').trim()}}});if(error)throw error;
          if(!data.session){msg('Account created. Check your email to confirm it, then sign in.');return}session=data.session}
        else{const {data,error}=await sb.auth.signInWithPassword({email,password:f.pw});if(error)throw error;session=data.session}
        el.remove();resolve(session)
      }catch(e){msg(e.message==='Invalid login credentials'?'Email or password is wrong.':e.message||'Something went wrong')}finally{const g=$('#vslgo');if(g)g.disabled=false}};
  }
  let ready=null;
  function getSession(){return ready||(ready=(async()=>{const {data}=await sb.auth.getSession();if(data.session){session=data.session;return session}return new Promise(r=>showLogin(r))})())}
  sb.auth.onAuthStateChange((ev,s)=>{if(ev==='PASSWORD_RECOVERY'){const pw=prompt('New password (at least 6 characters)');if(pw)sb.auth.updateUser({password:pw}).then(()=>alert('Password updated.'))}if(ev==='SIGNED_OUT')location.reload()});
  const snap=col=>({docs:[...(maps[col]||new Map()).entries()].map(([id,d])=>({id,exists:true,data:()=>d}))});
  const fire=col=>(subs[col]||[]).forEach(f=>{try{f(snap(col))}catch(e){console.error(e)}});
  function ensureChannel(){if(chan)return;chan=sb.channel('docs-all').on('postgres_changes',{event:'*',schema:'public',table:'docs'},p=>{
      const row=p.eventType==='DELETE'?p.old:p.new;const col=row?.col;if(!col||!maps[col])return;
      if(p.eventType==='DELETE')maps[col].delete(row.id);else maps[col].set(row.id,row.data);fire(col)}).subscribe(st=>{if(st==='CHANNEL_ERROR'||st==='TIMED_OUT')setTimeout(()=>{sb.removeChannel(chan);chan=null;ensureChannel();Object.keys(maps).forEach(load)},3000)})}
  async function load(col){let all=[],from=0;for(;;){const {data,error}=await sb.from('docs').select('id,data').eq('col',col).range(from,from+999);if(error)throw error;all=all.concat(data);if(data.length<1000)break;from+=1000}
    maps[col]=new Map(all.map(r=>[r.id,r.data]));fire(col)}
  const err=e=>{const x=new Error(e?.message||'error');x.code=e?.code||e?.message||'error';return x};
  const doc=path=>{const i=path.indexOf('/');const col=path.slice(0,i),id=path.slice(i+1);return {
    get:async()=>{const {data,error}=await sb.from('docs').select('data').eq('col',col).eq('id',id).maybeSingle();if(error)throw err(error);return {exists:!!data,id,data:()=>data?.data}},
    set:async d=>{const {error}=await sb.from('docs').upsert({col,id,data:JSON.parse(JSON.stringify(d))});if(error)throw err(error);if(maps[col]){maps[col].set(id,JSON.parse(JSON.stringify(d)));fire(col)}},
    update:async d=>{const patch=JSON.parse(JSON.stringify(d));const {error}=await sb.rpc('doc_merge',{p_col:col,p_id:id,p_patch:patch});if(error)throw err(error);if(maps[col]){maps[col].set(id,{...(maps[col].get(id)||{}),...patch});fire(col)}},
    delete:async()=>{const {error}=await sb.from('docs').delete().eq('col',col).eq('id',id);if(error)throw err(error);if(maps[col]){maps[col].delete(id);fire(col)}}}};
  const db={doc,collection:col=>({doc:id=>doc(col+'/'+id),
    add:async d=>{const id=Date.now().toString(36)+Math.random().toString(36).slice(2,8);await doc(col+'/'+id).set(d);return {id}},
    onSnapshot:(cb,onErr)=>{(subs[col]??=[]).push(cb);ensureChannel();if(maps[col])setTimeout(()=>cb(snap(col)),0);else load(col).catch(e=>onErr&&onErr(err(e)));return()=>{subs[col]=(subs[col]||[]).filter(f=>f!==cb)}}})};
  const user={canEdit:async()=>isCoach,can:async()=>true,id:async()=>session?.user?.id||null,
    profiles:async ids=>{ids=(ids||[]).filter(x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));if(!ids.length)return {};const {data}=await sb.from('members').select('id,name,email').in('id',ids);return Object.fromEntries((data||[]).map(r=>[r.id,{name:r.name||(r.email||'').split('@')[0]}]))},
    search:async q=>{q=String(q||'').trim();if(q.length<2)return [];const {data}=await sb.from('members').select('id,name,email').or(`name.ilike.%${q.replace(/[%,()]/g,'')}%,email.ilike.%${q.replace(/[%,()]/g,'')}%`).limit(8);return (data||[]).map(r=>({id:r.id,name:`${r.name} (${r.email})`}))}};
  window.VS={use:async name=>{await getSession();if(name==='db'){if(isCoach===false){const {data}=await sb.rpc('is_coach');isCoach=!!data}window.VS_EMAIL=(session?.user?.email||'').toLowerCase();window.VS_NAME=session?.user?.user_metadata?.name||'';return db}
      if(name==='user'){const {data}=await sb.rpc('is_coach');isCoach=!!data;window.VS_EMAIL=(session?.user?.email||'').toLowerCase();return user}return null},
    photos:(()=>{const sig=new Map();return {
      upload:async b=>{const p=`${session.user.id}/${Date.now().toString(36)}${Math.random().toString(36).slice(2,7)}.jpg`;const {error}=await sb.storage.from('chat').upload(p,b,{contentType:'image/jpeg',cacheControl:'31536000'});if(error)throw err(error);return p},
      urls:async ps=>{const need=[...new Set(ps)].filter(p=>!sig.has(p));if(need.length){const {data}=await sb.storage.from('chat').createSignedUrls(need,7*86400);(data||[]).forEach(r=>{if(r.signedUrl)sig.set(r.path,r.signedUrl)})}return Object.fromEntries(ps.map(p=>[p,sig.get(p)]))},
      remove:async ps=>{if(ps.length)await sb.storage.from('chat').remove(ps)}}})(),
    signOut:()=>sb.auth.signOut(),
    bulkSet:async rows=>{for(let i=0;i<rows.length;i+=200){const {error}=await sb.from('docs').upsert(rows.slice(i,i+200));if(error)throw err(error)}Object.keys(maps).forEach(c=>load(c))}};
})();
