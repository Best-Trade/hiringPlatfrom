// Context isolation through PgBouncer (transaction pooling): 2000 clients share 10 server connections.
import pg from 'pg';
const A='aa000000-0000-0000-0000-000000000001',B='bb000000-0000-0000-0000-000000000001';
const port=Number(process.argv[2]||54326);
let wrong=0,err=0,leakNoCtx=0; const t0=Date.now();
const run=async(i)=>{
  const c=new pg.Client({host:'127.0.0.1',port,database:'probe_hard',user:'app_api',password:'local-only'});
  try{ await c.connect();
    if(i%5===4){ // request that forgot BEGIN/context: must see 0 even though the pooled server connection was used by others
      const r=await c.query('SELECT count(*)::int n FROM app.jobs'); if(r.rows[0].n!==0) leakNoCtx++; return; }
    const a=i%2===0; await c.query('BEGIN');
    await c.query(`SELECT set_config('app.actor_kind','staff',true),set_config('app.company_id',$1,true),set_config('app.user_id','',true),set_config('app.candidate_id','',true)`,[a?A:B]);
    const r=await c.query('SELECT count(*)::int n FROM app.jobs'); await c.query('COMMIT');
    if(r.rows[0].n!==(a?2:1)) wrong++;
  }catch(e){err++; if(err===1) console.log('first error:',e.message)} finally{ await c.end().catch(()=>{}) }
};
const N=2000, batch=200;
for(let s=0;s<N;s+=batch) await Promise.all(Array.from({length:batch},(_,k)=>run(s+k)));
console.log(JSON.stringify({clients:N,serverPool:10,wrongTenantView:wrong,noContextLeaks:leakNoCtx,errors:err,ms:Date.now()-t0}));
