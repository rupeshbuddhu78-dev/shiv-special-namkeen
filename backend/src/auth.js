import jwt from 'jsonwebtoken'; import bcrypt from 'bcryptjs'; import {config} from './config.js';
export const hash=p=>bcrypt.hash(p,12); export const compare=(p,h)=>bcrypt.compare(p,h); export const token=u=>jwt.sign({sub:u._id.toString(),role:u.role,name:u.name},config.jwtSecret,{expiresIn:'2h'});
export function auth(req,res,next){try{const h=req.headers.authorization||'';req.user=jwt.verify(h.replace('Bearer ','').trim(),config.jwtSecret);next()}catch{res.status(401).json({error:'Authentication required'})}}
export const allow=(...roles)=>(req,res,next)=>roles.includes(req.user.role)?next():res.status(403).json({error:'Forbidden for this role'});
