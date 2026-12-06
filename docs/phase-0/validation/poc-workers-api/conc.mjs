const A='aa000000-0000-0000-0000-000000000001',B='bb000000-0000-0000-0000-000000000001';
let wrong=0,err=0;const t0=Date.now();
await Promise.all(Array.from({length:300},async(_,i)=>{const a=i%2===0;
 try{const r=await fetch('http://localhost:8795/db/jobs',{headers:{'x-test-company':a?A:B,'x-test-user':a?'aa100000-0000-0000-0000-000000000002':'bb100000-0000-0000-0000-000000000001'}});
 const j=await r.json(); if(j.jobs!==(a?2:1)||j.ctx!==(a?A:B))wrong++;}catch{err++}}));
console.log(JSON.stringify({requests:300,wrong,err,ms:Date.now()-t0}));
