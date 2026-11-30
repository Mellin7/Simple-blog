const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {test}=require('node:test');
test('Два автора, подписка и доступ к записям',async()=>{
 const port=33000+Math.floor(Math.random()*20000);
 const server=spawn(process.execPath,['server.js'],{cwd:__dirname,env:{...process.env,PORT:String(port),BLOG_DB:':memory:'}});
 try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Сервер завершился');})]);
 const base='http://127.0.0.1:'+port;
 async function call(action,d,cookie='',code=200){
  const r=await fetch(base+'/api/'+action,{method:d?'POST':'GET',headers:{cookie,'Content-Type':'application/json'},body:d?JSON.stringify(d):undefined});
  assert.equal(r.status,code,action);return {data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
 }
 const password='pass12345';
 const a=(await call('signup',{name:'Анна',password})).cookie;
 const b=(await call('signup',{name:'Борис',password})).cookie;
 const read=async c=>(await call('state',undefined,c)).data;
 const author=(await read(a)).user,reader=(await read(b)).user;
 await call('create',{title:'Открытая',body:'Привет',tags:'учёба,  Учёба',private:false},a);
 await call('create',{title:'Личная',body:'Секрет',tags:'тайна',private:true},a);
 let [hidden,open]=(await read(b)).posts;
 assert.equal(open.body,'Привет');assert.deepEqual(open.tags,['учёба']);
 await call('comment',{id:hidden.id,body:'Тест'},b,403);
 await call('comment',{id:hidden.id,body:'Личный комментарий'},a);
 for(const c of ['',b]){const p=(await read(c)).posts[0];assert.equal(p.body,'');assert.deepEqual(p.comments,[]);assert.deepEqual(p.tags,[]);}
 await call('follow',{author,on:true},b);assert.deepEqual((await read(b)).following,[author]);
 await call('request',{id:hidden.id},b);
 assert.equal((await read(a)).posts[0].requests[0].user,reader);
 await call('decide',{id:hidden.id,user:reader,allow:true},b,403);
 await call('decide',{id:hidden.id,user:reader,allow:true},a);
 assert.equal((await read(b)).posts[0].comments.length,1);
 await call('comment',{id:hidden.id,body:'Прочитал'},b);
 const edits={id:open.id,title:'Исправлено',tags:'',body:'Обновлено',private:true};
 await call('edit',edits,b,403);await call('edit',edits,a);
 await call('request',{id:open.id},b);await call('decide',{id:open.id,user:reader,allow:false},a);
 assert.equal((await read(b)).posts[1].status,'denied');assert.equal((await read(b)).posts[1].body,'');
 await call('delete',{id:hidden.id},b,403);await call('delete',{id:hidden.id},a);
 assert.equal((await read(b)).posts.length,1);
 await call('follow',{author,on:false},b);assert.deepEqual((await read(b)).following,[]);
 await call('logout',{},b);assert.equal((await read(b)).user,0);
 await call('login',{name:'Борис',password:'ошибка'},'',401);
 assert.equal((await read((await call('login',{name:'Борис',password})).cookie)).user,reader);
 }finally{server.kill();}
});
