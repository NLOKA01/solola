import jwt from 'jsonwebtoken';
export function signToken(user) { return jwt.sign({ id:user.id, username:user.username }, process.env.JWT_SECRET, { expiresIn:'7d' }); }
export function authRequired(req,res,next) {
 const token = req.headers.authorization?.replace(/^Bearer\s+/i,'');
 if (!token) return res.status(401).json({error:'Authentification requise.'});
 try { req.user = jwt.verify(token,process.env.JWT_SECRET); next(); }
 catch { return res.status(401).json({error:'Session invalide ou expirée.'}); }
}
