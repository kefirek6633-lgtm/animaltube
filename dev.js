// Lokalny podgląd: bez DATABASE_URL używa bazy w pamięci (dane znikają po wyłączeniu).
// Wgrywanie filmów lokalnie wymaga BLOB_READ_WRITE_TOKEN (vercel env pull .env.local).
if(!process.env.DATABASE_URL)process.env.LOCAL_DB='1';
const app=require('./api/index.js'),express=require('express');
const s=express();s.use(express.static(__dirname+'/public'));s.use(app);
s.listen(process.env.PORT||3000,()=>console.log('AnimalTube dev: http://localhost:'+(process.env.PORT||3000)));
