const $=id=>document.getElementById(id);
let state,editing=0;
function element(tag,text,css){
 const node=document.createElement(tag);
 if(text!==undefined) node.textContent=text;
 if(css)node.className=css;
 return node;
}
function button(label,action){const b=element('button',label);b.type='button';b.onclick=action;return b;}
function error(message){$('error').textContent=message;$('error').hidden=false;}
async function refresh(){
 const response=await fetch('/api/state');if(!response.ok)throw Error('Не удалось загрузить записи.');
 state=await response.json();draw();
}
async function change(action,data,done){
 try{
  const response=await fetch('/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  if(!response.ok)throw Error((await response.json()).error);
  $('error').hidden=true;if(done)done();await refresh();
 }catch(e){error(e.message);}
}
function editor(post){
 editing=post?.id||0;const f=$('compose');f.reset();
 $('editorTitle').textContent=post?'Редактирование записи':'Новая запись';
 if(post){for(const key of ['title','body'])f.elements[key].value=post[key];f.tags.value=post.tags.join(', ');f.private.checked=!!post.private;}
 $('editor').hidden=false;f.elements.title.focus();
}
function closeEditor(){editing=0;$('editor').hidden=true;$('compose').reset();}
$('cancel').onclick=closeEditor;
$('login').onsubmit=e=>{e.preventDefault();change(e.submitter?.value==='signup'?'signup':'login',Object.fromEntries(new FormData(e.target)),()=>e.target.reset());};
$('compose').onsubmit=e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.id=editing;change(editing?'edit':'create',d,closeEditor);};
function author(id){return state.people.find(p=>p.id===id)?.name||'';}
function article(p){
 const a=element('article'),owner=p.author===state.user;
 a.append(element('h2',p.title),element('div',author(p.author)+(p.private?' · По запросу':'')+(p.tags.length?' · '+p.tags.join(', '):''),'meta'));
 const actions=element('div',undefined,'row');
 if(state.user&&!owner){
  const on=state.following.includes(p.author);
  actions.append(button(on?'Отписаться':'Подписаться',()=>change('follow',{author:p.author,on:!on})));
 }
 if(owner){
  actions.append(button('Изменить',()=>editor(p)),button('Удалить',()=>{if(confirm('Удалить запись вместе с комментариями?'))change('delete',{id:p.id},()=>{if(editing===p.id)closeEditor();});}));
  for(const r of p.requests){
   const line=element('div',author(r.user)+' запрашивает доступ. ','row');
   for(const allow of [true,false])line.append(button(allow?'Одобрить':'Отклонить',()=>change('decide',{id:p.id,user:r.user,allow})));
   a.append(line);
  }
 }
 if(!p.visible){
  if(state.user&&!p.status)actions.append(button('Запросить доступ',()=>change('request',{id:p.id})));
  else a.append(element('p',p.status==='pending'?'Запрос отправлен':p.status==='denied'?'Запрос отклонён':'Войдите, чтобы запросить доступ.'));
  a.append(actions);return a;
 }
 a.append(element('p',p.body,'body'),actions);
 const details=element('details');details.append(element('summary','Комментарии ('+p.comments.length+')'));
 for(const c of p.comments)details.append(element('p',author(c.user)+': '+c.body,'body'));
 if(state.user){
  const form=element('form'),label=element('label','Ваш комментарий'),input=element('textarea');
  input.required=true;input.maxLength=1500;input.rows=2;label.append(input);form.append(label,element('button','Отправить'));
  form.onsubmit=e=>{e.preventDefault();change('comment',{id:p.id,body:input.value});};details.append(form);
 }
 a.append(details);return a;
}
function draw(){
 const account=$('account');account.replaceChildren();$('auth').hidden=!!state.user;
 if(state.user)account.append(element('span',author(state.user)),button('Написать',()=>editor()),button('Выйти',()=>change('logout',{},closeEditor)));
 const tag=$('tag'),old=tag.value;tag.replaceChildren(new Option('Все теги',''));
 const tags=[...new Set(state.posts.flatMap(p=>p.tags))].sort((a,b)=>a.localeCompare(b,'ru'));
 tags.forEach(t=>tag.add(new Option(t,t)));tag.value=tags.includes(old)?old:'';
 const feed=$('feed');feed.disabled=!state.user;if(!state.user)feed.value='all';
 const posts=state.posts.filter(p=>(!tag.value||p.tags.includes(tag.value))&&(feed.value==='all'||(feed.value==='mine'?state.user===p.author:state.following.includes(p.author))));
 if($('sort').selectedIndex===1)posts.sort((a,b)=>(a.tags[0]||'\uffff').localeCompare(b.tags[0]||'\uffff','ru'));
 $('posts').replaceChildren(...(posts.length?posts.map(article):[element('p','Записей пока нет.')]));
}
for(const id of ['feed','tag','sort'])$(id).onchange=draw;
refresh().catch(e=>error(e.message));
