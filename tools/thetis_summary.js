// usage: node thetis_summary.js <engine.js> <landmark dir>
const fs=require('fs'),path=require('path');
const FS=require(path.resolve(process.argv[2])); const dir=process.argv[3];
const rows=[];
for(const sub of fs.readdirSync(dir)){ for(const f of fs.readdirSync(path.join(dir,sub))){ if(!f.endsWith('.json'))continue;
  const j=JSON.parse(fs.readFileSync(path.join(dir,sub,f)));
  const p=+f.match(/^p(\d+)/)[1]; const grp=p>=32?'expert':'beginner';
  let r; try{ r=FS.analyze(j.frames, {}); }catch(e){ r={ok:false,reason:'crash:'+e.message}; }
  rows.push({f, sub, p, grp, r}); } }
const ok=rows.filter(x=>x.r.ok);
console.log('clips',rows.length,'ok',ok.length, 'fail reasons', JSON.stringify(rows.filter(x=>!x.r.ok).reduce((a,x)=>(a[x.r.reason]=(a[x.r.reason]||0)+1,a),{})));
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length, sd=a=>{const m=mean(a);return Math.sqrt(mean(a.map(v=>(v-m)**2)))};
function auc(a,b){let s=0;for(const x of a)for(const y of b)s+= x>y?1:x===y?0.5:0;return s/(a.length*b.length)}
const keys=['overall',...ok[0].r.checks.map(c=>c.key)];
for(const k of keys){ const g={}; for(const grp of ['beginner','expert']) g[grp]=ok.filter(x=>x.grp===grp).map(x=>k==='overall'?x.r.overall:x.r.checks.find(c=>c.key===k).score);
  console.log(k.padEnd(8), 'beg', mean(g.beginner).toFixed(1).padStart(5), '±', sd(g.beginner).toFixed(1).padStart(4), ' exp', mean(g.expert).toFixed(1).padStart(5),'±', sd(g.expert).toFixed(1).padStart(4), ' AUC', auc(g.expert,g.beginner).toFixed(2)); }
console.log('hand', JSON.stringify(ok.reduce((a,x)=>(a[x.r.hand]=(a[x.r.hand]||0)+1,a),{})));
if(process.argv[4]) fs.writeFileSync(process.argv[4], JSON.stringify(rows.map(x=>({f:x.f,grp:x.grp,ok:x.r.ok,reason:x.r.reason,overall:x.r.overall,hand:x.r.hand,m:x.r.metrics,checks:x.r.ok?Object.fromEntries(x.r.checks.map(c=>[c.key,c.score])):null,phases:x.r.ok?x.r.phases.map(p=>p.t):null}))));
