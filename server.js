const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(process.env.BLOG_DB || path.join(__dirname, 'blog.sqlite'));
db.exec(`
 PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, salt TEXT, hash TEXT);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER REFERENCES users, expires INTEGER);
 CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, author INTEGER REFERENCES users, title TEXT, body TEXT, tags TEXT, private INTEGER);
 CREATE TABLE IF NOT EXISTS follows(user INTEGER REFERENCES users, author INTEGER REFERENCES users, PRIMARY KEY(user,author));
 CREATE TABLE IF NOT EXISTS requests(post INTEGER REFERENCES posts ON DELETE CASCADE,user INTEGER REFERENCES users,status TEXT,PRIMARY KEY(post,user));
 CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY, post INTEGER REFERENCES posts ON DELETE CASCADE,user INTEGER REFERENCES users,body TEXT);
`);
const one = (q,...args) => db.prepare(q).get(...args);
const all = (q,...args) => db.prepare(q).all(...args);
const run = (q,...args) => db.prepare(q).run(...args);
function fail(status,message){ throw Object.assign(new Error(message),{status}); }
function field(value,max){ if(typeof value !== 'string' || !value.trim() || value.length>max) fail(400,'Проверьте заполненные поля и длину текста.'); return value.trim(); }
function statusFor(post,user){return one('SELECT status FROM requests WHERE post=? AND user=?',post,user)?.status || '';}
function readable(p,user){return !p.private || p.author===user || statusFor(p.id,user)==='approved';}
function state(user){
 const people=all('SELECT id,name FROM users ORDER BY name');
 const following=all('SELECT author FROM follows WHERE user=?',user).map(r=>r.author);
 const posts=all('SELECT * FROM posts ORDER BY id DESC').map(p=>{
   const visible=readable(p,user);
   return {id:p.id,author:p.author,title:p.title,private:p.private,status:statusFor(p.id,user),visible,
     body:visible?p.body:'',tags:visible?JSON.parse(p.tags):[],
     comments:visible?all('SELECT user,body FROM comments WHERE post=? ORDER BY id',p.id):[],
     requests:p.author===user?all("SELECT user FROM requests WHERE post=? AND status='pending'",p.id):[]};
 });
 return {user,people,following,posts};
}
function mutate(action,d,user,res,token){
 if(action==='signup'||action==='login'){
   const name=field(d.name,40);
   if(typeof d.password!=='string'||d.password.length>128||!d.password.length) fail(400,'Введите пароль длиной до 128 символов.');
   let u=one('SELECT * FROM users WHERE name=?',name);
   if(action==='signup'){
     if(d.password.length<8) fail(400,'В пароле нужно минимум 8 символов.');
     if(u) fail(409,'Имя уже занято.');
     const salt=crypto.randomBytes(16).toString('hex');
     run('INSERT INTO users(name,salt,hash) VALUES(?,?,?)',name,salt,crypto.scryptSync(d.password,salt,64).toString('hex'));
     u=one('SELECT * FROM users WHERE name=?',name);
   }else if(!u||!crypto.timingSafeEqual(crypto.scryptSync(d.password,u.salt,64),Buffer.from(u.hash,'hex'))) fail(401,'Неверное имя или пароль.');
   const key=crypto.randomBytes(32).toString('hex');
   run('INSERT INTO sessions VALUES(?,?,?)',key,u.id,Date.now()+86400000);
   res.setHeader('Set-Cookie','session='+key+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400');
   return;
 }
 if(!user) fail(401,'Сначала войдите в блог.');
 if(action==='logout'){run('DELETE FROM sessions WHERE token=?',token);res.setHeader('Set-Cookie','session=; Max-Age=0; Path=/; SameSite=Strict; HttpOnly');return;}
 if(action==='follow'){
   if(user===d.author||!one('SELECT id FROM users WHERE id=?',d.author)) fail(400,'Выберите другого автора.');
   if(d.on) run('INSERT OR IGNORE INTO follows VALUES(?,?)',user,d.author);
   else run('DELETE FROM follows WHERE user=? AND author=?',user,d.author);
   return;
 }
 if(action==='create'||action==='edit'){
   const title=field(d.title,120), body=field(d.body,10000);
   if(typeof d.tags!=='string'||d.tags.length>300) fail(400,'Слишком длинный список тегов.');
   const tags=[...new Set(d.tags.toLowerCase().split(',').map(t=>t.trim()).filter(Boolean))];
   if(action==='create') run('INSERT INTO posts(author,title,body,tags,private) VALUES(?,?,?,?,?)',user,title,body,JSON.stringify(tags),Number(!!d.private));
   else if(!run('UPDATE posts SET title=?,body=?,tags=?,private=? WHERE id=? AND author=?',title,body,JSON.stringify(tags),Number(!!d.private),d.id,user).changes) fail(403,'Редактировать может только автор.');
   return;
 }
 const p=one('SELECT * FROM posts WHERE id=?',d.id);
 if(!p) fail(404,'Запись не найдена.');
 if(action==='delete'||action==='decide'){
   if(p.author!==user) fail(403,'Действие доступно только автору.');
   if(action==='delete') run('DELETE FROM posts WHERE id=?',p.id);
   else if(!run("UPDATE requests SET status=? WHERE post=? AND user=? AND status='pending'",d.allow?'approved':'denied',p.id,d.user).changes) fail(409,'Запрос уже обработан.');
 }else if(action==='request'){
   if(!p.private||p.author===user) fail(400,'Запрос не требуется.');
   run("INSERT OR IGNORE INTO requests VALUES(?,?,'pending')",p.id,user);
 }else if(action==='comment'){
   if(!readable(p,user)) fail(403,'Нет доступа к записи.');
   run('INSERT INTO comments(post,user,body) VALUES(?,?,?)',p.id,user,field(d.body,1500));
 }else fail(404,'Неизвестное действие.');
}
http.createServer(async(req,res)=>{
 try{
   const url=new URL(req.url,'http://localhost');
   if(!url.pathname.startsWith('/api/')){
     const files={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']};
     const file=Object.hasOwn(files,url.pathname)&&files[url.pathname];
     if(!file) fail(404,'Страница не найдена.');
     res.setHeader('Content-Type',file[1]+'; charset=utf-8');res.end(fs.readFileSync(path.join(__dirname,'public',file[0])));return;
   }
   res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
   const token=(req.headers.cookie||'').match(/(?:^|; *)session=([a-f0-9]{64})(?:;|$)/)?.[1]||'';
   const user=one('SELECT user FROM sessions WHERE token=? AND expires>?',token,Date.now())?.user||0;
   if(req.method==='GET' && url.pathname==='/api/state'){res.end(JSON.stringify(state(user)));return;}
   if(req.method!=='POST'||req.headers['content-type']!=='application/json') fail(400,'Неверный формат запроса.');
   let bytes=0;const chunks=[];
   for await(const chunk of req){bytes+=chunk.length;if(bytes>100000) fail(413,'Слишком большой запрос.');chunks.push(chunk);}
   let data;try{data=JSON.parse(Buffer.concat(chunks));}catch{fail(400,'Некорректный JSON.');}
   mutate(url.pathname.slice(5),data,user,res,token);res.end('{}');
 }catch(e){res.statusCode=e.status||500;res.end(JSON.stringify({error:e.status?e.message:'Ошибка сервера.'}));}
}).listen(Number(process.env.PORT||3000),'127.0.0.1',()=>console.log('Блог: http://127.0.0.1:'+(process.env.PORT||3000)));
