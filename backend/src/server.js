import mongoose from 'mongoose'; import {app} from './app.js'; import {config} from './config.js';
if(config.mongoUri){mongoose.connect(config.mongoUri).then(()=>app.listen(config.port,()=>console.log(`API listening on ${config.port}`))).catch(e=>{console.error(e);process.exit(1)})}else app.listen(config.port,()=>console.log(`API listening on ${config.port} (MongoDB not configured)`));
