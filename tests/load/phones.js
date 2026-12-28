// N fake listening phones, started by run.js. argv: port N seconds cookiesFile
const http=require('http'),WebSocket=require(process.env.LOAD_ROOT+'/node_modules/ws'),fs=require('fs');
const [,,port,N,secs,cf]=process.argv;const cookies=JSON.parse(fs.readFileSync(cf));const n=+N;
const agent=new http.Agent({keepAlive:true,maxSockets:Infinity});
const poll=[],state=[],lag=[],rtt=[],dl=[];let errs=0,late=0,wsok=0,wsdrop=0,measuring=false,sent=0,errk={};
const bad=(k)=>{if(measuring){errs++;errk[k]=(errk[k]||0)+1}};
function req(i,path,arr,method='GET'){const t=performance.now();if(measuring)sent++;const r=http.request({port,host:'127.0.0.1',path,method,agent,headers:{cookie:cookies[i],'x-forwarded-for':`10.${i>>16&255}.${i>>8&255}.${i&255}`,'user-agent':'Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile'}},s=>{s.on('data',()=>{});s.on('end',()=>{const d=performance.now()-t;if(measuring&&arr)arr.push(d);if(s.statusCode>=400)bad('http'+s.statusCode)})});r.setTimeout(10000,()=>r.destroy(new Error('timeout')));r.on('error',e=>bad(e.code||e.message));r.end()}
function phone(i){const w=new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`,{headers:{cookie:cookies[i]},perMessageDeflate:false});w.on('open',()=>w.send('40'));
 w.on('message',d=>{const s=d.toString();if(s==='2')return w.send('3');if(s.startsWith('40')){wsok++;return}
  if(s.startsWith('42["fppPosition"')){if(measuring){const o=JSON.parse(s.slice(2))[1];if(o.sentAt===undefined&&o.positionSec!=null)lag.push(Date.now()-o.positionSec*1000-global.base)}}
  else if(s.startsWith('42["timesync"')){const o=JSON.parse(s.slice(2))[1];if(measuring)rtt.push(performance.now()-o.t1)}});
 w.on('close',()=>{wsdrop++});w.on('error',e=>bad('ws '+(e.code||e.message)));
 setInterval(()=>req(i,'/api/now-playing-audio',poll),1000);setInterval(()=>req(i,'/api/state',state),3000);setInterval(()=>req(i,'/api/heartbeat',null,'POST'),15000);
 setInterval(()=>{if(w.readyState===1)w.send('42'+JSON.stringify(['timesync',{t1:performance.now()}]))},10000)}
global.base=+process.env.LOAD_BASE;
const ramp=Math.min(15000,Math.max(2000,n*12));for(let i=0;i<n;i++)setTimeout(()=>phone(i),i*ramp/n);
const q=(a,p)=>{if(!a.length)return null;a.sort((x,y)=>x-y);return Math.round(a[Math.min(a.length-1,Math.floor(a.length*p))])};
setTimeout(()=>{measuring=true;const c0=process.cpuUsage(),t0=Date.now();
 if(process.env.CHANGE)setTimeout(()=>{ // song change: everyone fetches the new song at once
  let left=n;const t=performance.now();for(let i=0;i<n;i++)setTimeout(()=>{const a=performance.now();http.get({port,host:'127.0.0.1',path:'/api/audio-stream/Alpha',headers:{cookie:cookies[i]}},s=>{let b=0;s.on('data',d=>b+=d.length);s.on('end',()=>{dl.push(performance.now()-a);if(b<5e6)bad('short')})}).on('error',e=>bad('dl '+e.code))},Math.random()*1000)},2000);
 setTimeout(()=>{measuring=false;const c=process.cpuUsage(c0);const late=lag.filter(x=>x>100).length/Math.max(1,lag.length);
 console.log(JSON.stringify({n,connected:wsok-wsdrop,expected:Math.round(n*secs*(1+1/3+1/15)),sent,polls:poll.length,pollP50:q(poll,.5),pollP95:q(poll,.95),pollMax:q(poll,1),stateP95:q(state,.95),lagP50:q(lag,.5),lagP95:q(lag,.95),lagMax:q(lag,1),rttP95:q(rtt,.95),dl:dl.length?[dl.length,q(dl,.5),q(dl,.95),q(dl,1)]:undefined,errs,errk,genCpu:Math.round((c.user+c.system)/1e4/((Date.now()-t0)/1000))}));process.exit()},secs*1000)},ramp+4000);
