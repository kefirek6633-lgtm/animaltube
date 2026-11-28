const express=require('express'),crypto=require('crypto'),path=require('path'),fs=require('fs'),{promisify}=require('util');
const scrypt=promisify(crypto.scrypt);
const SITE=(process.env.SITE_URL||(process.env.VERCEL_PROJECT_PRODUCTION_URL?'https://'+process.env.VERCEL_PROJECT_PRODUCTION_URL:'http://localhost:3000')).replace(/\/$/,'');
/* baza: Neon Postgres (DATABASE_URL); do testów lokalnych PGlite (LOCAL_DB=1) */
let q;
if(process.env.DATABASE_URL){const{neon}=require('@neondatabase/serverless');const sql=neon(process.env.DATABASE_URL);q=(t,p=[])=>sql.query(t,p)}
else if(process.env.LOCAL_DB){const{PGlite}=require('@electric-sql/pglite');const pg=new PGlite();q=async(t,p=[])=>(await pg.query(t,p)).rows}
else q=async()=>{throw new Error('Brak DATABASE_URL')};
let ready;const init=()=>ready||(ready=(async()=>{for(const s of[
 'create table if not exists users(id bigserial primary key,name text not null,key text unique not null,hash text not null,salt text not null,created bigint not null)',
 'create table if not exists sessions(token text primary key,uid bigint not null,exp bigint not null)',
 'create table if not exists videos(id text primary key,title text,descr text,cat text,tags text,url text,thumb text,owner bigint,views int default 0,created bigint)',
 'create table if not exists likes(uid bigint,vid text,primary key(uid,vid))',
 'create table if not exists subs(uid bigint,ch bigint,primary key(uid,ch))',
 'create table if not exists comments(id bigserial primary key,vid text,uid bigint,text text,t bigint)',
 'create table if not exists fails(ip text,t bigint)',
 'create index if not exists comments_vid on comments(vid)','create index if not exists videos_created on videos(created desc)'])await q(s)})().catch(e=>{ready=null;throw e}));
const app=express();app.disable('x-powered-by');app.set('trust proxy',1);app.use(express.json({limit:'50kb'}));
const secure=SITE.startsWith('https');
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cookies=r=>Object.fromEntries((r.headers.cookie||'').split(';').map(c=>c.trim().split('=')).filter(a=>a[0]));
const h=f=>(q,s,n)=>Promise.resolve(f(q,s,n)).catch(e=>{console.error(e);s.status(500).json({error:/DATABASE_URL/.test(e.message)?'Baza danych nie jest podłączona do projektu.':'Błąd serwera.'})});
app.use((q,s,n)=>{s.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});
 try{if(q.method!=='GET'&&q.headers.origin&&new URL(q.headers.origin).host!==q.headers.host)return s.status(403).json({error:'Zabronione'})}catch{return s.status(400).json({error:'Zły Origin'})}n()});
app.use('/api',h(async(q,s,n)=>{q.user=null;const t=cookies(q).at_sid;await init();
 if(t){const r=await q_(t);if(r)q.user=r}n()}));
async function q_(t){const r=await q('select u.id,u.name from sessions s join users u on u.id=s.uid where s.token=$1 and s.exp>$2',[t,Date.now()]);return r[0]?{id:String(r[0].id),name:r[0].name}:null}
const need=(q,s,n)=>q.user?n():s.status(401).json({error:'Zaloguj się'});
const hash=async(p,salt)=>(await scrypt(p,salt,64)).toString('hex');
async function startSession(s,uid){const t=crypto.randomBytes(32).toString('hex');await q('insert into sessions values($1,$2,$3)',[t,uid,Date.now()+30*864e5]);
 s.cookie('at_sid',t,{httpOnly:true,sameSite:'lax',secure,maxAge:30*864e5,path:'/'})}
app.post('/api/register',h(async(q_,s)=>{const name=String(q_.body?.name||'').trim().slice(0,40),password=String(q_.body?.password||'');
 if(name.length<3||!/^[\p{L}\p{N} ._-]+$/u.test(name)||password.length<8)return s.status(400).json({error:'Nazwa min. 3 znaki (litery, cyfry, spacja . _ -), hasło min. 8 znaków.'});
 if((await q('select 1 from users where key=$1',[name.toLowerCase()])).length)return s.status(409).json({error:'Ta nazwa jest już zajęta.'});
 const salt=crypto.randomBytes(16).toString('hex');
 let r;try{r=await q('insert into users(name,key,hash,salt,created) values($1,$2,$3,$4,$5) returning id',[name,name.toLowerCase(),await hash(password,salt),salt,Date.now()])}catch(e){if(e.code==='23505')return s.status(409).json({error:'Ta nazwa jest już zajęta.'});throw e}
 await startSession(s,r[0].id);s.json({id:String(r[0].id),name})}));
app.post('/api/login',h(async(q_,s)=>{const ip=q_.ip||'?';
 if((await q('select count(*)::int c from fails where ip=$1 and t>$2',[ip,Date.now()-9e5]))[0].c>=10)return s.status(429).json({error:'Za dużo prób. Spróbuj za kilkanaście minut.'});
 const u=(await q('select * from users where key=$1',[String(q_.body?.name||'').trim().toLowerCase()]))[0];
 const ok=u&&crypto.timingSafeEqual(Buffer.from(await hash(String(q_.body.password||''),u.salt)),Buffer.from(u.hash));
 if(!ok){await q('insert into fails values($1,$2)',[ip,Date.now()]);await q('delete from fails where t<$1',[Date.now()-864e5]);return s.status(401).json({error:'Nieprawidłowa nazwa lub hasło.'})}
 await startSession(s,u.id);s.json({id:String(u.id),name:u.name})}));
app.post('/api/logout',h(async(q_,s)=>{const t=cookies(q_).at_sid;if(t)await q('delete from sessions where token=$1',[t]);s.clearCookie('at_sid',{path:'/'});s.json({ok:1})}));
app.get('/api/me',(q,s)=>q.user?s.json(q.user):s.status(401).json({error:'Brak sesji'}));
const VQ='select v.id,v.title,v.descr,v.cat,v.tags,v.url,v.thumb,v.owner,v.views,v.created,u.name as "ownerName",(select count(*)::int from likes l where l.vid=v.id) as likes from videos v join users u on u.id=v.owner';
const vo=v=>({id:v.id,title:v.title,desc:v.descr,cat:v.cat,tags:v.tags,url:v.url,thumb:v.thumb,owner:String(v.owner),ownerName:v.ownerName,likes:v.likes,views:v.views,createdAt:Number(v.created)});
app.get('/api/videos',h(async(q_,s)=>{s.set('Cache-Control','no-store');s.json((await q(VQ+' order by v.created desc limit 200')).map(vo))}));
app.get('/api/state',need,h(async(q_,s)=>s.json({subs:(await q('select ch from subs where uid=$1',[q_.user.id])).map(r=>String(r.ch)),likes:(await q('select vid from likes where uid=$1',[q_.user.id])).map(r=>r.vid)})));
/* upload: przeglądarka wysyła plik prosto do Vercel Blob; tu tylko wydajemy krótkotrwały token */
app.post('/api/blob',h(async(q_,s)=>{const{handleUpload}=require('@vercel/blob/client');
 if(q_.body?.type==='blob.generate-client-token'&&!q_.user)return s.status(401).json({error:'Zaloguj się'});
 s.json(await handleUpload({body:q_.body,request:q_,onBeforeGenerateToken:async()=>({allowedContentTypes:['video/mp4','video/webm','video/quicktime','image/jpeg'],maximumSizeInBytes:200*1024*1024,addRandomSuffix:true}),onUploadCompleted:async()=>{}}))}));
const okBlob=u=>{try{const x=new URL(u);return x.protocol==='https:'&&x.hostname.endsWith('.public.blob.vercel-storage.com')}catch{return false}};
app.post('/api/videos',need,h(async(q_,s)=>{const b=q_.body||{},t=String(b.title||'').trim().slice(0,100);
 if(!t)return s.status(400).json({error:'Podaj tytuł.'});if(!okBlob(b.url)||(b.thumb&&!okBlob(b.thumb)))return s.status(400).json({error:'Nieprawidłowy adres pliku.'});
 const id=crypto.randomBytes(5).toString('hex');
 await q('insert into videos(id,title,descr,cat,tags,url,thumb,owner,created) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,t,String(b.desc||'').slice(0,2000),String(b.cat||'Inne').slice(0,40),String(b.tags||'').slice(0,200),b.url,b.thumb||'',q_.user.id,Date.now()]);s.json({id})}));
app.delete('/api/videos/:id',need,h(async(q_,s)=>{const v=(await q('select * from videos where id=$1',[q_.params.id]))[0];if(!v||String(v.owner)!==q_.user.id)return s.status(403).json({error:'Brak uprawnień'});
 try{await require('@vercel/blob').del([v.url,v.thumb].filter(Boolean))}catch(e){console.error('blob del',e.message)}
 for(const t of['likes','comments'])await q(`delete from ${t} where vid=$1`,[v.id]);await q('delete from videos where id=$1',[v.id]);s.json({ok:1})}));
app.post('/api/videos/:id/view',h(async(q_,s)=>{await q('update videos set views=views+1 where id=$1',[q_.params.id]);s.json({ok:1})}));
app.post('/api/videos/:id/like',need,h(async(q_,s)=>{const r=await q('delete from likes where uid=$1 and vid=$2 returning 1',[q_.user.id,q_.params.id]);if(!r.length)await q('insert into likes values($1,$2) on conflict do nothing',[q_.user.id,q_.params.id]);s.json({ok:1})}));
app.post('/api/subs/:ch',need,h(async(q_,s)=>{if(q_.user.id===q_.params.ch)return s.status(400).json({error:'Nie możesz obserwować siebie.'});if(!/^\d+$/.test(q_.params.ch))return s.status(400).json({error:'Zły kanał'});
 const r=await q('delete from subs where uid=$1 and ch=$2 returning 1',[q_.user.id,q_.params.ch]);if(!r.length)await q('insert into subs values($1,$2) on conflict do nothing',[q_.user.id,q_.params.ch]);s.json({ok:1})}));
app.get('/api/comments',h(async(q_,s)=>s.json((await q('select c.text,c.t,u.name from comments c join users u on u.id=c.uid where c.vid=$1 order by c.t desc limit 200',[String(q_.query.vid)])).map(c=>({text:c.text,t:Number(c.t),name:c.name})))));
app.post('/api/comments',need,h(async(q_,s)=>{const t=String(q_.body?.text||'').trim().slice(0,1000);if(!t)return s.status(400).json({error:'Pusty komentarz'});await q('insert into comments(vid,uid,text,t) values($1,$2,$3,$4)',[String(q_.body.vid),q_.user.id,t,Date.now()]);s.json({ok:1})}));
/* SEO */
app.get('/robots.txt',(q,s)=>s.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`));
app.get('/sitemap.xml',h(async(q_,s)=>{await init();const vs=await q('select id,title,descr,url,thumb,created from videos order by created desc limit 5000');
 s.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n<url><loc>${SITE}/</loc><priority>1.0</priority></url>\n`+vs.map(v=>`<url><loc>${SITE}/v/${v.id}</loc><lastmod>${new Date(Number(v.created)).toISOString()}</lastmod><video:video><video:thumbnail_loc>${esc(v.thumb||SITE+'/poster.jpg')}</video:thumbnail_loc><video:title>${esc(v.title)}</video:title><video:description>${esc(v.descr||v.title)}</video:description><video:content_loc>${esc(v.url)}</video:content_loc><video:publication_date>${new Date(Number(v.created)).toISOString()}</video:publication_date></video:video></url>`).join('\n')+'\n</urlset>')}));
let tpl;const T=()=>tpl||(tpl=fs.readFileSync(path.join(__dirname,'..','public','app.html'),'utf8').replaceAll('%SITE%',SITE));
const swap=(x,re,t)=>x.replace(re,()=>t);
app.get('/v/:id',h(async(q_,s)=>{await init();const v=(await q('select v.*,u.name as "ownerName" from videos v join users u on u.id=v.owner where v.id=$1',[q_.params.id]))[0];if(!v)return s.status(404).type('html').send(T());
 const t=esc(v.title+' – AnimalTube'),d=esc((v.descr||v.title).slice(0,155)),i=esc(v.thumb||SITE+'/poster.jpg'),u=SITE+'/v/'+v.id;let x=T();
 x=swap(x,/<title>.*?<\/title>/,`<title>${t}</title>`);x=swap(x,/<meta name="description" content="[^"]*">/,`<meta name="description" content="${d}">`);
 x=swap(x,/<link rel="canonical"[^>]*>/,`<link rel="canonical" id="canon" href="${u}">`);
 for(const[a,b]of[['property="og:title"',t],['property="og:description"',d],['property="og:image"',i],['property="og:url"',u],['property="og:type"','video.other'],['name="twitter:title"',t],['name="twitter:description"',d],['name="twitter:image"',i]])x=swap(x,new RegExp(`<meta ${a} content="[^"]*">`),`<meta ${a} content="${b}">`);
 const ld={'@context':'https://schema.org','@type':'VideoObject',name:v.title,description:v.descr||v.title,thumbnailUrl:v.thumb||SITE+'/poster.jpg',uploadDate:new Date(Number(v.created)).toISOString(),contentUrl:v.url,inLanguage:'pl',author:{'@type':'Person',name:v.ownerName},publisher:{'@type':'Organization',name:'AnimalTube'}};
 s.type('html').send(x.replace('</head>',`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g,'\\u003c')}</script></head>`))}));
app.get('/',(q,s)=>s.type('html').send(T()));
app.use((q,s)=>s.status(404).type('text/plain').send('Nie znaleziono'));
module.exports=app;
