const $=id=>document.getElementById(id)
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
let last={}
const style=document.createElement('style')
style.textContent='.historical .metrics b{color:#686f67}.historical .source{font-weight:600;color:#874009}'
document.head.append(style)
function lampState(id,list){
 const a=Array.isArray(list)?list:[]
 const n=s=>a.filter(t=>t.state===s).length
 const w=n('waiting'),r=n('running')
 if(w||r)return [w?'red':'yellow',w?'等待确认':'任务进行中',id==='m'?'仅主聊天':r+' 个进行中 · '+w+' 个待确认']
 if(!Array.isArray(list))return ['unknown','状态未连接','等待同步']
 if(id==='m')return ['unknown','状态待确认',n('reply')?'上次主聊天回复已结束':'仅主聊天']
 if(!a.length||n('idle')!==a.length)return ['unknown','状态待确认',n('interrupted')?'有任务中断':'暂无可靠状态']
 return ['green','任务已结束','当前无进行中任务']
}
const two=n=>String(n).padStart(2,'0')
function clock(t,full=false){
 const d=new Date(t),now=new Date()
 return (full||d.toDateString()!==now.toDateString()?(d.getMonth()+1)+'/'+d.getDate()+' ':'')+two(d.getHours())+':'+two(d.getMinutes())
}
function reset(o){
 if(!o.resetsAt)return (o.reset||'').replace(/重置$/,'').replace(/days?/g,'天').replace(/hours?/g,'时').replace(/minutes?/g,'分').replace(/, /g,'')
 const ms=o.resetsAt*1000-Date.now()
 if(ms<=0)return '待刷新'
 const m=Math.ceil(ms/60000)
 return m>=1440?clock(o.resetsAt*1000,true):clock(o.resetsAt*1000)+' · '+Math.floor(m/60)+'时'+m%60+'分'
}
function metric(o,old){
 if(o?.empty)return '<div class="metric"><small>'+esc(o.label)+'剩余</small><b>—</b></div>'
 if(o?.resetsAt&&o.resetsAt*1000<=Date.now())return '<div class="metric"><small>'+esc(o.label.replace('额度',''))+'剩余</small><b>—</b><small>已过重置时间</small></div>'
 if(!o)return '<div class="metric">暂无额度</div>'
 const v=Math.min(100,Math.max(0,Number(o.value)))
 const tone=old?'#81877f':v<10?'#bc352b':v<20?'#c7750c':v<50?'#9d7518':'#24775b'
 return '<div class="metric"><small>'+esc(o.label.replace('额度',''))+'剩余</small><b>'+Math.round(v*10)/10+'%</b><progress style="--bar:'+tone+'" max="100" value="'+v+'"></progress><small>'+esc(reset(o))+'</small></div>'
}
function block(id,name,items,q,hint){
 const [color,label,detail]=lampState(id,items)
 const lights=[['red','待确认'],['yellow','进行中'],['green','已结束']].map(([c,t])=>'<div class="'+c+'"><i></i>'+t+'</div>').join('')
 const snap=id!=='c'
 const old=!!q?.stale||!Number.isFinite(q?.at)||Date.now()<q.at||Date.now()-q.at>(snap?300000:135000)||!!(!snap&&hint)
 let note=old?(id==='c'?(hint||'等待同步'):(id==='g'?'需采集模型用量':'需采集通用设置')):(snap?'设置页快照':'同步成功')
 const history=snap&&Number.isFinite(q?.at)&&q.at>0&&q.at<=Date.now()&&q.items?.length
 if(history)note=old?'历史快照 '+clock(q.at)+' · 非实时':(q.via==='截图导入'?'截图 ':'设置页快照 ')+clock(q.at)
 else if(!snap&&Number.isFinite(q?.at))note+=(old?' · 旧值已隐藏 ':' ')+clock(q.at)
 if((old&&!history)||!q?.items?.length)q={items:[{label:id==='m'?'每周':'5 小时',empty:true},{label:id==='m'?'额外':'每周',empty:true}]}
 const status=items?.some(x=>x.state==='waiting'||x.state==='running')?(id==='m'?'主聊天进行中':detail.replaceAll(' 个','').replaceAll(' ','')):label
 const body='<div class="top" data-state="'+color+'"><div><h2>'+name+'</h2><small role="status">'+esc(status)+'</small></div><div class="lights">'+lights+'</div></div>'+
 '<div class="metrics">'+(q?.items||[]).slice(0,2).map(o=>metric(o,old)).join('')+(id==='m'&&q.extra?'<div class="metric"><small>额外剩余</small><b>'+esc(q.extra)+'</b><small>词元</small></div>':'')+'</div>'+
 '<div class="source '+(old?'old':'')+'">'+esc(note)+'</div>'
 $(id).classList.toggle('historical',!!(history&&old))
 if($(id).innerHTML!==body)$(id).innerHTML=body
}
async function get(p){
 const r=await fetch('/api/'+p+location.search,{cache:'no-store',signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error()
 return r.json()
}
let data={},cache={}
function fit(){
 const main=document.querySelector('main')
 const overflow=()=>[...document.querySelectorAll('article')].some(el=>el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1)
 main.classList.remove('tight','minimal')
 if(overflow())main.classList.add('tight')
 if(overflow())main.classList.add('minimal')
}
function display(){
 const {tasks={},quota={}}=data.agents||{}
 const c=data.state==='unknown'||!data.checkedAt||Date.now()-Date.parse(data.checkedAt)>15000?undefined:data.list
 block('c','Codex',c,last,last.issue)
 for(const id of ['g','m']){
  const live=quota[id]
  if(live?.items?.length&&Number.isFinite(live.at)&&live.at>0&&live.at<=Date.now()&&live.at>=(cache[id]?.at||0))cache[id]=live
  block(id,id==='g'?'Gemini':'Muse',tasks[id],live&&live===cache[id]?live:{...cache[id],stale:true},data.agents?.hints?.[id])
 }
}
let active=false,next=0,timer
window.addEventListener('resize',fit)
window.visualViewport?.addEventListener('resize',fit)
async function refresh(){
 if(active||document.hidden)return
 active=true
 try{
 const a=get('activity').then(v=>{if(!v.agents)throw Error();data=v;$('sync').textContent='页面连接 '+clock(Date.now())+':'+two(new Date().getSeconds())}).catch(()=>{data={};$('sync').textContent='连接中断'})
 if(Date.now()>=next){
 next=Date.now()+15000
 await Promise.all([a,get('status').then(p=>{last={issue:p.issue,at:Date.parse(p.updatedAt),stale:p.status!=='ready',items:p.windows.map(x=>({...x,value:x.remainingPercent}))}}).catch(()=>{last.stale=true;last.issue="连接中断"})])
 }else await a
 display();fit()
 }finally{active=false;timer=setTimeout(refresh,4000)}
}
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden){next=0;refresh()}})
display();refresh()
