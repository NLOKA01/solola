import dotenv from 'dotenv';
dotenv.config({ path: new URL('../../.env', import.meta.url) });
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { ExpressPeerServer } from 'peer';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { Server } from 'socket.io';
import { query, pool } from './db.js';
import { authRequired, signToken } from './auth.js';
import { storeFile, getFile } from './storage.js';

// Origines autorisées pour le client (plusieurs possibles, séparées par des virgules).
const origins=(process.env.CLIENT_URL||'http://localhost:5173').split(',').map(o=>o.trim()).filter(Boolean);
// HTTPS : activé si HTTPS_ENABLED=true et si les fichiers de certificat existent.
const keyPath=process.env.SSL_KEY_PATH||'../certs/solola.key', certPath=process.env.SSL_CERT_PATH||'../certs/solola.crt';
const useHttps=process.env.HTTPS_ENABLED==='true'&&fs.existsSync(keyPath)&&fs.existsSync(certPath);
const app=express();
const server=useHttps?https.createServer({key:fs.readFileSync(keyPath),cert:fs.readFileSync(certPath)},app):http.createServer(app);
const io=new Server(server,{cors:{origin:origins,methods:['GET','POST']}}); // Socket.IO (WebSocket en priorité)
app.use(helmet({crossOriginResourcePolicy:{policy:'cross-origin'}}));
app.use(cors({origin:origins}));
// Serveur PeerJS privé (signalisation WebRTC) servi sur /peerjs par le même serveur que l'API.
// PeerJS et Socket.IO partagent le même serveur HTTP(S) : on route nous-mêmes les connexions WebSocket
// (/peerjs/peerjs -> PeerJS, /socket.io -> Socket.IO) pour éviter qu'un des deux ne rejette l'autre.
let peerWss;
app.use('/peerjs',ExpressPeerServer(server,{path:'/',allow_discovery:false,
 createWebSocketServer:o=>(peerWss=new WebSocketServer({noServer:true,path:o.path}))}));
server.on('upgrade',(req,socket,head)=>{
 if(req.url?.startsWith('/peerjs/peerjs')&&peerWss)peerWss.handleUpgrade(req,socket,head,ws=>peerWss.emit('connection',ws,req));
});
app.use(express.json({limit:'2mb'}));
app.use('/api/auth',rateLimit({windowMs:15*60*1000,max:100}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:25*1024*1024}});
const online=new Map();
const callRooms=new Map(); // conversationId -> { callId, callType, isGroup, callerId, participants: Map(userId -> peerId) }
async function leaveCall(conversationId,uid){
 const room=callRooms.get(conversationId);if(!room||!room.participants.has(uid))return;
 room.participants.delete(uid);
 // Appel privé, ou groupe vide : l'appel se termine pour tout le monde.
 if(!room.isGroup||room.participants.size===0){
  callRooms.delete(conversationId);
  await query(`UPDATE call_logs SET ended_at=NOW(),status=CASE WHEN status='initiated' THEN 'missed' ELSE 'ended' END WHERE id=$1`,[room.callId]).catch(console.error);
  io.to(`conversation:${conversationId}`).emit('call:ended',{conversationId,by:uid});
 } else io.to(`conversation:${conversationId}`).emit('call:participant-left',{conversationId,userId:uid});
}
const bucketName=process.env.MINIO_BUCKET||'solola-files';
// Les fichiers sont servis par l'API (/api/files/<clé>) : même origine que l'application,
// donc aucun problème de contenu mixte en HTTPS et le bucket MinIO peut rester privé.
function normalizeFileUrl(value){
 if(!value) return value;
 if(value.startsWith('/api/files/')) return value;
 const m=value.match(/^https?:\/\/[^/]+\/[^/]+\/([^?#]+)/i);
 return m?`/api/files/${m[1]}`:value;
}

app.get('/api/health',(_,res)=>res.json({status:'ok',service:'solola-api',https:useHttps}));
// Téléchargement/lecture d'un fichier stocké dans MinIO (images, vocaux, documents), avec support Range pour l'audio.
app.get('/api/files/:key',async(req,res)=>{
 try{
  const key=decodeURIComponent(req.params.key);
  if(key.includes('/')||key.includes('..'))return res.sendStatus(400);
  const obj=await getFile(key,req.headers.range);
  res.status(obj.ContentRange?206:200);
  res.set({'Content-Type':obj.ContentType||'application/octet-stream','Accept-Ranges':'bytes','Cache-Control':'public, max-age=31536000, immutable'});
  if(obj.ContentLength!=null)res.set('Content-Length',String(obj.ContentLength));
  if(obj.ContentRange)res.set('Content-Range',obj.ContentRange);
  obj.Body.on('error',()=>res.destroy());obj.Body.pipe(res);
 }catch(e){res.sendStatus(e.name==='NoSuchKey'?404:500);}
});
app.post('/api/auth/register',async(req,res)=>{
 try { const {username,displayName,email,password}=req.body;
  if(!username||!displayName||!email||!password||password.length<8) return res.status(400).json({error:'Renseigne tous les champs. Mot de passe : 8 caractères minimum.'});
  const hash=await bcrypt.hash(password,12);
  const r=await query('INSERT INTO users(username,display_name,email,password_hash) VALUES($1,$2,$3,$4) RETURNING id,username,display_name,email,avatar_url,about',[username.toLowerCase(),displayName,email.toLowerCase(),hash]);
  const user=r.rows[0]; res.status(201).json({user,token:signToken(user)});
 } catch(e){res.status(e.code==='23505'?409:500).json({error:e.code==='23505'?'Nom d’utilisateur ou email déjà utilisé.':'Impossible de créer le compte.'});}
});
app.post('/api/auth/login',async(req,res)=>{
 try {const {email,password}=req.body; const r=await query('SELECT * FROM users WHERE email=$1',[String(email||'').toLowerCase()]);
  if(!r.rowCount||!await bcrypt.compare(password||'',r.rows[0].password_hash)) return res.status(401).json({error:'Identifiants incorrects.'});
  const u=r.rows[0],user={id:u.id,username:u.username,display_name:u.display_name,email:u.email,avatar_url:u.avatar_url,about:u.about};
  res.json({user,token:signToken(user)});
 }catch{res.status(500).json({error:'Erreur de connexion.'});}
});
app.get('/api/me',authRequired,async(req,res)=>{const r=await query('SELECT id,username,display_name,email,avatar_url,about,last_seen FROM users WHERE id=$1',[req.user.id]);res.json(r.rows[0]);});
app.get('/api/users',authRequired,async(req,res)=>{const q=`SELECT id,username,display_name,avatar_url,about FROM users WHERE id<>$1 AND ($2 = '%%' OR username ILIKE $2 OR display_name ILIKE $2) ORDER BY display_name LIMIT 30`;const r=await query(q,[req.user.id,`%${req.query.q||''}%`]);res.json(r.rows);});
app.get('/api/conversations',authRequired,async(req,res)=>{
 const r=await query(`SELECT c.id,c.title,c.is_group,c.created_at,cm.archived_at,cm.role,
 (SELECT json_build_object('id',u.id,'username',u.username,'display_name',u.display_name,'avatar_url',u.avatar_url,'about',u.about) FROM conversation_members cm2 JOIN users u ON u.id=cm2.user_id WHERE cm2.conversation_id=c.id AND u.id<>$1 LIMIT 1) AS contact,
 (SELECT json_build_object('id',m.id,'content',m.content,'message_type',m.message_type,'created_at',m.created_at,'sender_id',m.sender_id,'is_deleted',m.is_deleted)
  FROM messages m WHERE m.conversation_id=c.id
  AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=$1)
  ORDER BY m.created_at DESC LIMIT 1) AS last_message,
 (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id=c.id AND m.sender_id<>$1
  AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=$1)) AS message_count
 FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id WHERE cm.user_id=$1 AND (($2::boolean = TRUE AND cm.archived_at IS NOT NULL) OR ($2::boolean = FALSE AND cm.archived_at IS NULL))
 ORDER BY COALESCE((SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id=c.id
  AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=$1)),c.created_at) DESC`,[req.user.id,req.query.archived==='true']);res.json(r.rows.map(c=>({...c,last_message:c.last_message?{...c.last_message,file_url:normalizeFileUrl(c.last_message.file_url)}:null})));
});

// Recherche plein texte limitée à la conversation et aux messages visibles du membre.
app.get('/api/conversations/:id/search',authRequired,async(req,res)=>{
 try {
  const term=String(req.query.q||'').trim();
  if(term.length<2) return res.json([]);
  const member=await query('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[req.params.id,req.user.id]);
  if(!member.rowCount) return res.sendStatus(403);
  const r=await query(`SELECT m.id,m.content,m.message_type,m.file_name,m.created_at,m.sender_id
    FROM messages m WHERE m.conversation_id=$1 AND m.is_deleted=FALSE
    AND (COALESCE(m.content,'') ILIKE $2 OR COALESCE(m.file_name,'') ILIKE $2)
    AND NOT EXISTS(SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=$3)
    ORDER BY m.created_at DESC LIMIT 50`,[req.params.id,`%${term}%`,req.user.id]);
  res.json(r.rows);
 } catch(e){console.error(e);res.status(500).json({error:'Recherche impossible.'});}
});

// Archiver/restaurer une conversation pour le compte courant.
app.patch('/api/conversations/:id/archive',authRequired,async(req,res)=>{
 const archived=Boolean(req.body?.archived);
 const r=await query('UPDATE conversation_members SET archived_at=$1 WHERE conversation_id=$2 AND user_id=$3 RETURNING conversation_id',[archived?new Date():null,req.params.id,req.user.id]);
 if(!r.rowCount)return res.sendStatus(404);
 res.json({success:true,archived});
});

// Supprimer une conversation de sa propre liste. Pour un groupe, le créateur/admin peut supprimer le groupe entier.
app.delete('/api/conversations/:id',authRequired,async(req,res)=>{
 try {
  const c=await query(`SELECT c.id,c.is_group,c.created_by,cm.role FROM conversations c
   JOIN conversation_members cm ON cm.conversation_id=c.id
   WHERE c.id=$1 AND cm.user_id=$2`,[req.params.id,req.user.id]);
  if(!c.rowCount)return res.sendStatus(404);
  const row=c.rows[0];
  if(row.is_group && ['admin','owner'].includes(row.role) && req.query.everyone==='true'){
    await query('DELETE FROM conversations WHERE id=$1',[req.params.id]);
    io.to(`conversation:${req.params.id}`).emit('conversation:removed',{id:req.params.id});
    io.in(`conversation:${req.params.id}`).socketsLeave(`conversation:${req.params.id}`);
    return res.json({success:true,deletedForEveryone:true});
  }
  await query('DELETE FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[req.params.id,req.user.id]);
  io.to(`user:${req.user.id}`).emit('conversation:removed',{id:req.params.id});
  io.in(`user:${req.user.id}`).socketsLeave(`conversation:${req.params.id}`);
  res.json({success:true,deletedForEveryone:false});
 }catch(e){console.error(e);res.status(500).json({error:'Suppression de la conversation impossible.'});}
});

// Suppression en lot des conversations sélectionnées.
app.post('/api/conversations/bulk-delete',authRequired,async(req,res)=>{
 const ids=[...new Set((req.body?.ids||[]).filter(x=>typeof x==='string'))].slice(0,100);
 const groupIds=[...new Set((req.body?.groupIds||[]).filter(x=>typeof x==='string'))].filter(x=>ids.includes(x));
 if(!ids.length)return res.status(400).json({error:'Aucune conversation sélectionnée.'});
 // Les groupes sont supprimés pour tous uniquement si l'utilisateur en est administrateur.
 if(groupIds.length){
  const allowed=await query(`SELECT c.id FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id
   WHERE c.id=ANY($1::uuid[]) AND c.is_group=TRUE AND cm.user_id=$2 AND cm.role IN ('admin','owner')`,[groupIds,req.user.id]);
  if(allowed.rowCount) {
   const approved=allowed.rows.map(r=>r.id);
   approved.forEach(id=>io.to(`conversation:${id}`).emit('conversation:removed',{id}));
   await query('DELETE FROM conversations WHERE id=ANY($1::uuid[])',[approved]);
   approved.forEach(id=>io.in(`conversation:${id}`).socketsLeave(`conversation:${id}`));
  }
 }
 await query('DELETE FROM conversation_members WHERE user_id=$1 AND conversation_id=ANY($2::uuid[])',[req.user.id,ids]);
 ids.forEach(id=>io.in(`user:${req.user.id}`).socketsLeave(`conversation:${id}`));
 res.json({success:true,deleted:ids.length,groupsDeleted:groupIds.length});
});

app.post('/api/conversations/direct',authRequired,async(req,res)=>{
 const {userId}=req.body;if(!userId||userId===req.user.id)return res.status(400).json({error:'Destinataire invalide.'});
 const found=await query(`SELECT c.id FROM conversations c JOIN conversation_members a ON a.conversation_id=c.id AND a.user_id=$1 JOIN conversation_members b ON b.conversation_id=c.id AND b.user_id=$2 WHERE c.is_group=false LIMIT 1`,[req.user.id,userId]);
 if(found.rowCount)return res.json({id:found.rows[0].id});
 const c=await query('INSERT INTO conversations(is_group,created_by) VALUES(false,$1) RETURNING id',[req.user.id]);
 await query('INSERT INTO conversation_members(conversation_id,user_id) VALUES($1,$2),($1,$3)',[c.rows[0].id,req.user.id,userId]);
 [req.user.id,userId].forEach(id=>io.in(`user:${id}`).socketsJoin(`conversation:${c.rows[0].id}`));
 io.to(`user:${userId}`).emit('conversation:new',{id:c.rows[0].id});res.status(201).json({id:c.rows[0].id});
});
app.post('/api/conversations/group',authRequired,async(req,res)=>{
 const {title,userIds=[]}=req.body;const members=[...new Set([req.user.id,...userIds])];if(!title?.trim()||members.length<3)return res.status(400).json({error:'Un groupe doit avoir un nom et au moins 3 membres.'});
 const c=await query('INSERT INTO conversations(title,is_group,created_by) VALUES($1,true,$2) RETURNING id,title,is_group',[title.trim(),req.user.id]);
 for(const id of members)await query('INSERT INTO conversation_members(conversation_id,user_id,role) VALUES($1,$2,$3)',[c.rows[0].id,id,id===req.user.id?'admin':'member']);
 members.forEach(id=>{io.in(`user:${id}`).socketsJoin(`conversation:${c.rows[0].id}`);io.to(`user:${id}`).emit('conversation:new',c.rows[0]);});res.status(201).json(c.rows[0]);
});
app.get('/api/conversations/:id/messages',authRequired,async(req,res)=>{
 try {
  const member=await query('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[req.params.id,req.user.id]);
  if(!member.rowCount) return res.sendStatus(403);
  const r=await query(`SELECT m.*,json_build_object('id',u.id,'username',u.username,'display_name',u.display_name,'avatar_url',u.avatar_url) AS sender
   FROM messages m LEFT JOIN users u ON u.id=m.sender_id
   WHERE m.conversation_id=$1
    AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=$2)
   ORDER BY m.created_at DESC LIMIT 100`,[req.params.id,req.user.id]);
  res.json(r.rows.reverse().map(m=>({...m,file_url:normalizeFileUrl(m.file_url)})));
 } catch(e) { console.error('Chargement messages:',e); res.status(500).json({error:'Impossible de charger les messages.'}); }
});

// Modification d'un message texte : seul son auteur peut le modifier.
app.patch('/api/messages/:id',authRequired,async(req,res)=>{
 try {
  const content=typeof req.body?.content==='string'?req.body.content.trim():'';
  if(!content || content.length>10000) return res.status(400).json({error:'Le message doit contenir entre 1 et 10 000 caractères.'});
  const result=await query(`UPDATE messages m SET content=$1, edited_at=NOW()
   WHERE m.id=$2 AND m.sender_id=$3 AND m.message_type='text' AND COALESCE(m.is_deleted,FALSE)=FALSE
    AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=m.conversation_id AND cm.user_id=$3)
   RETURNING m.*`,[content,req.params.id,req.user.id]);
  if(!result.rowCount) return res.status(404).json({error:'Message introuvable, supprimé ou non modifiable.'});
  const message=result.rows[0];
  io.to(`conversation:${message.conversation_id}`).emit('message:updated',message);
  res.json(message);
 } catch(e) { console.error('Modification message:',e); res.status(500).json({error:'Impossible de modifier le message.'}); }
});

// Suppression personnelle ou pour tous les participants.
app.delete('/api/messages/:id',authRequired,async(req,res)=>{
 try {
  const scope=req.body?.scope==='everyone'?'everyone':'me';
  const found=await query(`SELECT m.id,m.conversation_id,m.sender_id,m.is_deleted
   FROM messages m WHERE m.id=$1`,[req.params.id]);
  if(!found.rowCount) return res.status(404).json({error:'Message introuvable.'});
  const message=found.rows[0];
  const member=await query('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[message.conversation_id,req.user.id]);
  if(!member.rowCount) return res.sendStatus(403);

  if(scope==='everyone') {
   if(String(message.sender_id)!==String(req.user.id)) return res.status(403).json({error:'Tu peux supprimer pour tout le monde uniquement tes propres messages.'});
   if(message.is_deleted) return res.json({success:true,scope:'everyone',message:{...message,message_type:'deleted',content:null,is_deleted:true}});
   const updated=await query(`UPDATE messages SET content=NULL,file_url=NULL,file_name=NULL,mime_type=NULL,
    message_type='deleted',is_deleted=TRUE,edited_at=NOW() WHERE id=$1 RETURNING *`,[req.params.id]);
   const deletedMessage=updated.rows[0];
   io.to(`conversation:${message.conversation_id}`).emit('message:deleted',{
    id:message.id,conversation_id:message.conversation_id,scope:'everyone',message:deletedMessage
   });
   return res.json({success:true,scope:'everyone',message:deletedMessage});
  }

  await query(`INSERT INTO message_hidden(message_id,user_id) VALUES($1,$2) ON CONFLICT(message_id,user_id) DO NOTHING`,[message.id,req.user.id]);
  return res.json({success:true,scope:'me',id:message.id,conversation_id:message.conversation_id});
 } catch(e) { console.error('Suppression message:',e); res.status(500).json({error:'Impossible de supprimer le message. Vérifie les journaux de l’API.'}); }
});

app.post('/api/conversations/:id/upload',authRequired,upload.single('file'),async(req,res)=>{
 try{if(!req.file)return res.status(400).json({error:'Fichier manquant.'});const m=await query('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[req.params.id,req.user.id]);if(!m.rowCount)return res.sendStatus(403);
 const stored=await storeFile(req.file);const type=req.file.mimetype.startsWith('audio/')?'audio':req.file.mimetype.startsWith('image/')?'image':'file';
 const result=await query('INSERT INTO messages(conversation_id,sender_id,content,message_type,file_name,file_url,mime_type,duration_seconds) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[req.params.id,req.user.id,req.body.caption||'',type,req.file.originalname,stored.url,req.file.mimetype,Number.parseInt(req.body.duration,10)||null]);
 const msg={...result.rows[0],file_url:normalizeFileUrl(result.rows[0].file_url),sender:{id:req.user.id}};io.to(`conversation:${req.params.id}`).emit('message:new',msg);res.status(201).json(msg);
 }catch(e){console.error(e);res.status(500).json({error:'Échec du stockage du fichier. Vérifie MinIO.'});}
});
// Historique des appels d'une conversation.
app.get('/api/conversations/:id/calls',authRequired,async(req,res)=>{
 try{const m=await query('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[req.params.id,req.user.id]);if(!m.rowCount)return res.sendStatus(403);
  const r=await query('SELECT id,caller_id,call_type,status,started_at,ended_at FROM call_logs WHERE conversation_id=$1 ORDER BY started_at DESC LIMIT 50',[req.params.id]);res.json(r.rows);
 }catch(e){console.error(e);res.status(500).json({error:'Impossible de charger l’historique des appels.'});}
});

io.use(async(socket,next)=>{try{const jwt=(await import('jsonwebtoken')).default;const token=socket.handshake.auth?.token;if(!token)return next(new Error('unauthorized'));socket.user=jwt.verify(token,process.env.JWT_SECRET);next();}catch{next(new Error('unauthorized'));}});
io.on('connection',async socket=>{
 const uid=socket.user.id;socket.join(`user:${uid}`);online.set(uid,socket.id);await query('UPDATE users SET last_seen=NULL WHERE id=$1',[uid]);
 const rooms=await query('SELECT conversation_id FROM conversation_members WHERE user_id=$1',[uid]);rooms.rows.forEach(r=>socket.join(`conversation:${r.conversation_id}`));
 io.emit('presence:update',{userId:uid,status:'online'});
 socket.on('message:send',async payload=>{try{
  const {conversationId,content,type='text',replyTo}=payload||{};if(!conversationId||(!content?.trim()&&type==='text')||String(content||'').length>10000)return;
  const member=await query('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[conversationId,uid]);if(!member.rowCount)return;
  const r=await query('INSERT INTO messages(conversation_id,sender_id,content,message_type,reply_to) VALUES($1,$2,$3,$4,$5) RETURNING *',[conversationId,uid,content,type,replyTo||null]);
  const msg={...r.rows[0],sender:{id:uid}};io.to(`conversation:${conversationId}`).emit('message:new',msg);
 }catch(e){socket.emit('message:error',{error:'Message non envoyé.'});}});
 socket.on('conversation:join',async({conversationId})=>{
  if(!conversationId)return;
  const member=await query('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[conversationId,uid]);
  if(member.rowCount) socket.join(`conversation:${conversationId}`);
 });
  socket.on('typing:start',({conversationId})=>socket.to(`conversation:${conversationId}`).emit('typing:update',{userId:uid,typing:true}));
 socket.on('typing:stop',({conversationId})=>socket.to(`conversation:${conversationId}`).emit('typing:update',{userId:uid,typing:false}));
 socket.on('message:read',async({conversationId})=>{await query(`INSERT INTO message_receipts(message_id,user_id,read_at) SELECT id,$2,NOW() FROM messages WHERE conversation_id=$1 AND sender_id<>$2 ON CONFLICT(message_id,user_id) DO UPDATE SET read_at=NOW()`,[conversationId,uid]);socket.to(`conversation:${conversationId}`).emit('message:read:update',{conversationId,userId:uid});});
 // ---- Appels : une salle d'appel en mémoire par conversation ------------------
 // Appel privé = 2 participants ; appel de groupe = maillage (chaque participant appelle les autres via PeerJS).
 socket.on('call:invite',async({conversationId,callType,peerId}={},ack)=>{try{
  if(!['audio','video'].includes(callType)||!peerId||!socket.rooms.has(`conversation:${conversationId}`))return ack?.({error:'Appel impossible.'});
  if(callRooms.has(conversationId))return ack?.({error:'Un appel est déjà en cours dans cette discussion.'});
  const conv=await query('SELECT is_group,title FROM conversations WHERE id=$1',[conversationId]);if(!conv.rowCount)return ack?.({error:'Conversation introuvable.'});
  const who=await query('SELECT display_name FROM users WHERE id=$1',[uid]);
  const log=await query('INSERT INTO call_logs(conversation_id,caller_id,call_type) VALUES($1,$2,$3) RETURNING id',[conversationId,uid,callType]);
  const isGroup=conv.rows[0].is_group;
  callRooms.set(conversationId,{callId:log.rows[0].id,callType,isGroup,callerId:uid,participants:new Map([[uid,peerId]])});
  socket.to(`conversation:${conversationId}`).emit('call:incoming',{conversationId,callType,from:uid,fromName:who.rows[0]?.display_name||'Un contact',isGroup,title:conv.rows[0].title});
  ack?.({ok:true});
 }catch(e){console.error('call:invite',e);ack?.({error:'Appel impossible.'});}});
 // Un participant accepte : il reçoit les peerIds déjà présents et les appelle lui-même.
 socket.on('call:join',({conversationId,peerId}={},ack)=>{
  const room=callRooms.get(conversationId);
  if(!room||!peerId||!socket.rooms.has(`conversation:${conversationId}`))return ack?.({error:'Cet appel est terminé.'});
  const others=[...room.participants.entries()].filter(([id])=>id!==uid).map(([userId,pid])=>({userId,peerId:pid}));
  room.participants.set(uid,peerId);
  query(`UPDATE call_logs SET status='answered' WHERE id=$1 AND status='initiated'`,[room.callId]).catch(console.error);
  socket.to(`conversation:${conversationId}`).emit('call:participant-joined',{conversationId,userId:uid});
  ack?.({callType:room.callType,participants:others});
 });
 socket.on('call:reject',async({conversationId}={})=>{
  const room=callRooms.get(conversationId);if(!room)return;
  io.to(`user:${room.callerId}`).emit('call:rejected',{by:uid,conversationId,isGroup:room.isGroup});
  if(!room.isGroup&&room.participants.size===1){
   callRooms.delete(conversationId);
   await query(`UPDATE call_logs SET status='rejected',ended_at=NOW() WHERE id=$1`,[room.callId]).catch(console.error);
   io.to(`conversation:${conversationId}`).emit('call:ended',{conversationId,by:uid});
  }
 });
 socket.on('call:leave',({conversationId}={})=>leaveCall(conversationId,uid));
 socket.on('call:end',({conversationId}={})=>leaveCall(conversationId,uid));
 socket.on('disconnect',async()=>{online.delete(uid);for(const cid of [...callRooms.keys()])leaveCall(cid,uid);await query('UPDATE users SET last_seen=NOW() WHERE id=$1',[uid]);io.emit('presence:update',{userId:uid,status:'offline',lastSeen:new Date().toISOString()});});
});
const port=process.env.PORT||4000;server.listen(port,()=>console.log(`Solola API + Socket.IO + PeerJS sur http${useHttps?'s':''}://localhost:${port}`));
process.on('SIGTERM',async()=>{server.close();await pool.end();});
