import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import { v2 as cloudinary } from 'cloudinary';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { User } from '../src/models.js';
import { token } from '../src/auth.js';

test('customer uploads a profile photo, saves it and sees it on next profile fetch', async t => {
  const account = { _id:'507f191e810c19729de860ea', role:'customer', name:'Buyer', phone:'9000000000',
    accountStatus:'active', sessionVersion:0, save: t.mock.fn(async()=>{}) };
  t.mock.method(User,'findById',async()=>account);
  const original = config.cloudinary;
  config.cloudinary = { cloudName:'demo', apiKey:'mock', apiSecret:'mock' };
  t.after(()=>{config.cloudinary=original});
  const url = 'https://res.cloudinary.com/demo/image/upload/shiv-special-namkeen/profiles/photo.png';
  const stream = t.mock.method(cloudinary.uploader,'upload_stream',(options,cb)=>{
    assert.equal(options.folder,'shiv-special-namkeen/profiles');
    return new Writable({write(_,enc,done){done()},final(done){cb(null,{secure_url:url});done()}});
  });
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const api='http://127.0.0.1:'+server.address().port+'/api';
  const headers={Authorization:'Bearer '+token(account)};
  const upload=folder=>{
    const body=new FormData();
    if(folder) body.append('folder',folder);
    body.append('image',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],{type:'image/png'}),'photo.png');
    return fetch(api+'/uploads/image',{method:'POST',headers,body});
  };
  assert.equal((await upload('products')).status,403);
  assert.equal((await upload()).status,403);
  const result=await upload('profiles');
  assert.equal(result.status,200);
  assert.equal(stream.mock.callCount(),1);
  const {url:avatarUrl}=await result.json();
  const saved=await fetch(api+'/users/me',{method:'PATCH',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({avatarUrl,name:'Buyer Test',phone:account.phone,address:'Patna'})});
  assert.equal(saved.status,200);
  assert.equal(account.save.mock.callCount(),1);
  const profile=await (await fetch(api+'/users/me',{headers})).json();
  assert.equal(profile.avatarUrl,url);
  assert.equal(profile.name,'Buyer Test');
});
