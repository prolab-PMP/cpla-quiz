'use strict';
// The Railway configuration editor is already an administrative surface.
// This lets the authorized daily operator save checked purchases without
// creating a public backdoor, password, token, or customer-facing endpoint.
module.exports=async function reviewBatch(pool,handler) {
  const raw=process.env.MEMBERSHIP_REVIEW_BATCH;
  if(!raw)return;
  try {
    const jobs=JSON.parse(raw);
    if(!Array.isArray(jobs)||jobs.length>100)throw Error('리뷰 배치는 100건 이하 배열이어야 합니다.');
    await pool.query(`CREATE TABLE IF NOT EXISTS wx_membership_review_jobs (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL, action TEXT NOT NULL,
      result JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    for(const job of jobs){
      if(!/^[a-zA-Z0-9_-]{8,120}$/.test(job.jobId||'')||!['approve','flag','revoke'].includes(job.action)||!job.requestId)throw Error('리뷰 작업 번호와 처리를 확인해 주세요.');
      const old=await pool.query('SELECT result FROM wx_membership_review_jobs WHERE id=$1',[job.jobId]);
      if(old.rowCount){console.log('[MEMBERSHIP_REVIEW_RESULT]',JSON.stringify({jobId:job.jobId,requestId:job.requestId,duplicate:true,result:old.rows[0].result}));continue;}
      const response={code:200,status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
      await handler({params:{id:job.requestId},body:job,user:{id:null}},response);
      const result={status:response.code,...response.body};
      await pool.query('INSERT INTO wx_membership_review_jobs(id,request_id,action,result) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',[job.jobId,job.requestId,job.action,result]);
      console.log('[MEMBERSHIP_REVIEW_RESULT]',JSON.stringify({jobId:job.jobId,requestId:job.requestId,action:job.action,result}));
    }
  } catch(error){console.error('[MEMBERSHIP_REVIEW_BATCH_ERROR]',error.message);}
};
