// Load test: how many listening phones can this machine handle?
//   LOAD_ROOT=<ShowPilot folder> node tests/load/run.js 200,400,600 20
// Starts its own throwaway ShowPilot (tests/lib/harness.js: temp folder, own
// port and database, 127.0.0.1 only) and never touches a real install.
const R=process.env.LOAD_ROOT||require('path').resolve(__dirname,'../..'),os=require('os'),path=require('path'),fs=require('fs'),{execFileSync,spawn,execSync}=require('child_process');const {startShowPilot}=require(R+'/tests/lib/harness'),{ShowPlayer}=require(R+'/tests/lib/showplayer');const WS=require(R+'/node_modules/ws');
// A 4-minute, 192 kbps MP3 (silent frames), 5.8 MB.
function song(){const out=[];let acc=0;for(let i=0;i<Math.floor(240*44100/1152);i++){acc+=144*192000%44100;let p=0;if(acc>=44100){acc-=44100;p=1}const f=Buffer.alloc(Math.floor(144*192000/44100)+p);f[0]=0xFF;f[1]=0xFB;f[2]=0xB0|(p<<1);out.push(f)}return Buffer.concat(out)}
(async()=>{const levels=process.argv[2].split(',').map(Number),secs=+process.argv[3]||20;
 const base=Date.now();
 const d=new WS.Server({port:0,host:'127.0.0.1'});await new Promise(r=>d.once('listening',r));const dport=d.address().port;let rate=0;d.on('connection',()=>console.log('daemon link up'));
 setInterval(()=>{for(const c of d.clients)c.send(JSON.stringify({type:'position',playing:true,filename:'Alpha.mp3',positionSec:(Date.now()-base)/1000,serverTimestamp:Date.now()}))},+process.env.POS||500);
setInterval(()=>{for(const c of d.clients)c.send(JSON.stringify({type:'syncPoint',playing:true,filename:'Alpha.mp3',positionSec:(Date.now()-base)/1000,serverTimestamp:Date.now()}))},1000);
 const sp=await startShowPilot();const pl=new ShowPlayer(sp);const names=['Alpha','Bravo','Charlie','Delta'].concat(Array.from({length:20},(_,i)=>'Song '+i));
 await pl.call('POST','/sync-sequences',{playlistName:'Show',sequences:names.map((n,i)=>({name:n,mediaName:n+'.mp3',playlistIndex:i+1,durationSeconds:240}))});
 const b=song(),h=require('crypto').createHash('sha256').update(b).digest('hex');await fetch(sp.base+`/api/plugin/audio-cache/upload?hash=${h}&mediaName=Alpha.mp3`,{method:'POST',headers:{authorization:'Bearer '+sp.showToken,'content-type':'audio/mpeg'},body:b}).then(async r=>console.log('upload',r.status));
 sp.db.prepare("UPDATE config SET plugin_fpp_host='127.0.0.1',audio_daemon_port="+dport+",audio_enabled=1").run();pl.playlist=names;await pl.play('Alpha');
 // Only our own copy: the process whose working folder is the temp app folder.
 const pid=+fs.readdirSync('/proc').filter(x=>/^\d+$/.test(x)).find(x=>{try{return fs.readlinkSync(`/proc/${x}/cwd`)===sp.app&&/server\.js/.test(fs.readFileSync(`/proc/${x}/cmdline`,'utf8'))}catch{return false}});if(!pid)throw new Error('server not found');
 const ck=path.join(sp.dir,'cookies.json');
 const cpu=()=>{const s=fs.readFileSync(`/proc/${pid}/stat`,'utf8').split(') ')[1].split(' ');return (+s[11]+ +s[12])*10};const rss=()=>+/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`,'utf8'))[1]/1024|0;
 setInterval(()=>pl.call('POST','/position',{sequence:'Alpha',position:(Date.now()-base)/1000%240}).catch(()=>{}),500);setInterval(()=>pl.call('POST','/heartbeat',{pluginVersion:'0.14.48'}).then(()=>sp.db.prepare("UPDATE config SET plugin_fpp_host='127.0.0.1'").run()).catch(()=>{}),5000);
 await new Promise(r=>setTimeout(r,8000));
 const np=await fetch(sp.base+'/api/now-playing-audio',{headers:{cookie:sp.viewerCookie('x')}}).then(r=>r.json());console.log('now playing',np.playing,np.hasAudio);
 for(const n of levels){fs.writeFileSync(ck,JSON.stringify(Array.from({length:n},(_,i)=>sp.viewerCookie('p'+i))));
  const g=spawn(process.execPath,[path.join(__dirname,'phones.js'),sp.port,n,secs,ck],{stdio:['ignore','pipe','inherit'],env:{...process.env,LOAD_ROOT:R,LOAD_BASE:String(base)}});let o='';g.stdout.on('data',x=>o+=x);
  const ramp=Math.min(15000,Math.max(2000,n*12))+4000;await new Promise(r=>setTimeout(r,ramp));const c0=cpu(),t0=Date.now();await new Promise(r=>setTimeout(r,secs*1000-300));const c=Math.round((cpu()-c0)/(Date.now()-t0)*100);const m=rss();await new Promise(r=>g.on('exit',r));
  let j;try{j=JSON.parse(o)}catch{j=o}console.log(JSON.stringify({...j,srvCpu:c,srvMB:m}));await new Promise(r=>setTimeout(r,4000))}
 const l=sp.log();if(/error/i.test(l))console.log(l.split('\n').filter(x=>/error/i.test(x)).slice(-4).join('\n'));await sp.stop();process.exit()})();
