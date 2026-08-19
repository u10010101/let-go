(() => {
  'use strict';

  const canvas=document.getElementById('world');
  const ctx=canvas.getContext('2d',{alpha:true});
  const soundBtn=document.getElementById('soundBtn');
  const startScreen=document.getElementById('startScreen');
  const startBtn=document.getElementById('startBtn');
  const autoBtn=document.getElementById('autoBtn');
  const startBest=document.getElementById('startBest');
  const dailyBtn=document.getElementById('dailyBtn');
  const hud=document.getElementById('hud');
  const exitAutoBtn=document.getElementById('exitAutoBtn');
  const scoreEl=document.getElementById('score');
  const phaseLabel=document.getElementById('phaseLabel');
  const goalHint=document.getElementById('goalHint');
  const livesEl=document.getElementById('lives');
  const tapHint=document.getElementById('tapHint');
  const perfectEl=document.getElementById('perfect');
  const gameOver=document.getElementById('gameOver');
  const finalScore=document.getElementById('finalScore');
  const resultTitle=document.getElementById('resultTitle');
  const resultPhase=document.getElementById('resultPhase');
  const recordSummary=document.getElementById('recordSummary');
  const againBtn=document.getElementById('againBtn');
  const newSeedBtn=document.getElementById('newSeedBtn');
  const dailyBtnEnd=document.getElementById('dailyBtnEnd');
  const shareHint=document.getElementById('shareHint');
  const seedLabel=document.getElementById('seedLabel');
  const seedToggle=document.getElementById('seedToggle');
  const seedForm=document.getElementById('seedForm');
  const seedInput=document.getElementById('seedInput');

  const P=window.DP;
  const TRAIL_SECONDS=.42;
  const MAX_PEND_TRAIL=Math.ceil(TRAIL_SECONDS/P.DT);
  const MAX_BALL_TRAIL=52;
  const STORAGE_PREFIX='letgo_v19';
  const AUDIO_PREF_KEY='letgo_v19:audio';
  const PHASES=[
    {min:0,name:'第一境 · 观测',short:'观测',next:4,tag:'静观其变'},
    {min:4,name:'第二境 · 留痕',short:'留痕',next:8,tag:'开始留下痕迹'},
    {min:8,name:'第三境 · 成纹',short:'成纹',next:14,tag:'冷光开始长出纹理'},
    {min:14,name:'第四境 · 微明',short:'微明',next:22,tag:'中轴与下方开始微明'},
    {min:22,name:'第五境 · 潮光',short:'潮光',next:null,tag:'整片空间开始泛起潮光'}
  ];

  let dpr=1,W=0,H=0,scale=90,pivotX=0,pivotY=0;
  let state='title';
  let gameSeed=((Date.now()>>>0)^0x6a09e667)>>>0;
  let round=0,score=0,perfectStreak=0,maxPerfectStreak=0,lives=3;
  let pend=[0,0,0,0],roundTime=0,target=null;
  let pendTrail=[],ballTrail=[],particles=[];
  let projectile=null,upper=null;
  let lastTs=0,acc=0;
  let roundStartReal=0;
  let flash=0,basketPulse=0,basketShake=0,cutPulse=0;
  let audioCtx=null;
  let audioReady=false;
  let audioEnabled=safeGet(AUDIO_PREF_KEY,'on')!=='off';
  let audioNodes=null;
  let nextSparkleAt=0;
  let debugTarget=null;
  let currentGhost=null;
  const missGhosts=new Map();
  let ambientStars=[],ambientDust=[];
  let shareFlashTimer=0;
  let autoPlay=false, autoReleaseAt=null;

  function clamp(v,a,b){return Math.max(a,Math.min(b,v));}

  function resize(){
    dpr=Math.min(2,window.devicePixelRatio||1);
    W=window.innerWidth;H=window.innerHeight;
    canvas.width=Math.floor(W*dpr);canvas.height=Math.floor(H*dpr);
    canvas.style.width=W+'px';canvas.style.height=H+'px';
    ctx.setTransform(dpr,0,0,dpr,0,0);
    scale=Math.min(W*.24,H*.12);
    pivotX=W*.5;
    pivotY=H*.14;
    rebuildAmbient();
  }
  window.addEventListener('resize',resize,{passive:true});
  resize();

  function worldToScreen(x,y){ return [pivotX+x*scale,pivotY+y*scale]; }

  function safeGet(key,fallback=''){
    try{return localStorage.getItem(key) ?? fallback;}catch(_){return fallback;}
  }
  function safeSet(key,value){
    try{localStorage.setItem(key,String(value));}catch(_){/* noop */}
  }
  function getBestScore(){ return Number(safeGet(`${STORAGE_PREFIX}:best`,0))||0; }
  function getSeedBest(seed){ return Number(safeGet(`${STORAGE_PREFIX}:seed:${seed>>>0}`,0))||0; }
  function storeRecords(latestScore){
    const previousBest=getBestScore();
    const previousSeedBest=getSeedBest(gameSeed);
    const newBest=Math.max(previousBest,latestScore);
    const newSeedBest=Math.max(previousSeedBest,latestScore);
    safeSet(`${STORAGE_PREFIX}:best`,newBest);
    safeSet(`${STORAGE_PREFIX}:seed:${gameSeed>>>0}`,newSeedBest);
    return {
      previousBest,previousSeedBest,
      best:newBest,seedBest:newSeedBest,
      isNewBest:latestScore>previousBest,
      isNewSeedBest:latestScore>previousSeedBest
    };
  }

  function todaySeed(){
    const now=new Date();
    const stamp=(now.getFullYear()*10000 + (now.getMonth()+1)*100 + now.getDate())>>>0;
    return P.hash(stamp,0x91e10da5)>>>0;
  }

  function isTodaySeed(){ return (gameSeed>>>0)===(todaySeed()>>>0); }

  function phaseFor(n){
    let chosen=PHASES[0];
    for(const p of PHASES){ if(n>=p.min) chosen=p; }
    return chosen;
  }

  function nextPhaseFor(n){
    const current=phaseFor(n);
    return PHASES.find(p=>p.min===current.next) || null;
  }

  function resultTitleFor(scoreValue,maxPerfect){
    if(scoreValue>=30) return '潮光之上';
    if(scoreValue>=22) return maxPerfect>=5?'留光者':'观潮者';
    if(scoreValue>=14) return maxPerfect>=4?'微光收集者':'观纹者';
    if(scoreValue>=8) return maxPerfect>=3?'留痕者':'成纹者';
    if(scoreValue>=4) return '试着放手';
    if(scoreValue>=1) return '第一次放手';
    return '尚未接住任何光';
  }

  function ghostKey(){ return `${gameSeed>>>0}:${round}`; }

  function updateSeedUI(){
    seedToggle.textContent=`seed ${gameSeed>>>0}`;
    seedInput.value=String(gameSeed>>>0);
  }

  function updateStartSummary(){
    const best=getBestScore();
    const bestText=best>0?`最高 ${best}`:'最高 0';
    const daily=isTodaySeed()?' · 已选今日挑战':'';
    startBest.textContent=`${bestText}${daily}`;
  }

  function updateSoundUI(){
    soundBtn.textContent=audioEnabled?'音':'静';
    soundBtn.classList.toggle('off', !audioEnabled);
    soundBtn.setAttribute('aria-pressed', audioEnabled?'true':'false');
    soundBtn.setAttribute('aria-label', audioEnabled?'关闭声音':'开启声音');
  }

  function setShareHint(text,ttl=1600){
    shareHint.textContent=text;
    if(shareFlashTimer) clearTimeout(shareFlashTimer);
    shareFlashTimer=setTimeout(()=>{shareHint.textContent='';},ttl);
  }

  function updateAutoButton(){
    const show=autoPlay && state==='swing';
    exitAutoBtn.classList.toggle('hidden', !show);
  }

  function setSeedFromInput(){
    const raw=seedInput.value.trim();
    if(!/^\d+$/.test(raw)){ updateSeedUI(); return false; }
    const n=Number(raw);
    if(!Number.isFinite(n)){ updateSeedUI(); return false; }
    gameSeed=(Math.floor(n)>>>0);
    updateSeedUI();
    updateStartSummary();
    return true;
  }

  function hideSeedEditor(){
    seedForm.classList.add('hidden');
    seedToggle.style.display='';
  }

  function showSeedEditor(){
    seedToggle.style.display='none';
    seedForm.classList.remove('hidden');
    seedInput.value=String(gameSeed>>>0);
    requestAnimationFrame(()=>{seedInput.focus();seedInput.select();});
  }

  function updateLives(){
    const dots=livesEl.querySelectorAll('span');
    dots.forEach((dot,i)=>dot.classList.toggle('lost',i>=lives));
  }

  function updateProgressUI(){
    const phase=phaseFor(score);
    phaseLabel.textContent=autoPlay?`${phase.name} · 自动` : phase.name;
    const next=nextPhaseFor(score);
    if(autoPlay){
      goalHint.textContent=next?`自动最优演示中 · 下一境 ${next.short}`:'自动最优演示中';
    }else if(next){
      goalHint.textContent=`再拿 ${Math.max(0,next.min-score)} 分进入 ${next.short}`;
    }else{
      goalHint.textContent='继续让潮光生长';
    }
  }

  function resetRun(keepSeed=true, forceAuto=autoPlay){
    autoPlay=!!forceAuto;
    if(!keepSeed) gameSeed=((Date.now()>>>0)^Math.floor(Math.random()*0xffffffff))>>>0;
    updateSeedUI();
    updateStartSummary();
    score=0;round=0;perfectStreak=0;maxPerfectStreak=0;lives=3;
    missGhosts.clear();
    scoreEl.textContent='0';
    updateLives();
    updateProgressUI();
    setShareHint('');
    hud.classList.remove('hidden');
    gameOver.classList.remove('visible');
    startScreen.classList.remove('visible');
    updateAutoButton();
    beginRound();
  }

  function useTodaySeed(startNow=false){
    gameSeed=todaySeed();
    updateSeedUI();
    updateStartSummary();
    if(startNow) resetRun(true);
  }

  function findAutoReleaseTime(state0,target0){
    const landings=P.scanLandings(state0);
    let best=null;
    for(const s of landings){
      const dx=Math.abs(s.x-target0.x);
      const inHit=dx<=target0.hitHalfWidth;
      const inVisual=dx<=target0.halfWidth*.19;
      const score=inVisual?dx-0.2:inHit?dx:dx+2;
      if(!best || score<best.score || (Math.abs(score-best.score)<1e-9 && s.t<best.t)){
        best={t:s.t,score};
      }
    }
    return best?best.t:(target0.assistWindows && target0.assistWindows[0] ? (target0.assistWindows[0].start+target0.assistWindows[0].end)*0.5 : P.RELEASE_DELAY+.35);
  }

  function beginRound(){
    state='swing';
    const setup=P.roundSetup(gameSeed,round,score);
    pend=setup.state.slice();
    target=setup.target;
    debugTarget=target.metrics;
    autoReleaseAt=autoPlay?findAutoReleaseTime(pend,target):null;
    roundTime=0;acc=0;projectile=null;upper=null;
    currentGhost=missGhosts.get(ghostKey())||null;
    pendTrail=[];ballTrail=[];particles=[];
    basketPulse=.12;basketShake=0;cutPulse=0;flash=0;
    roundStartReal=performance.now();
    tapHint.classList.add('hidden');
    updateProgressUI();
    updateAutoButton();
    if(round===0 && !autoPlay){
      setTimeout(()=>{ if(state==='swing' && round===0 && roundTime>=P.RELEASE_DELAY*.8) tapHint.classList.remove('hidden'); },620);
    }
    lastTs=performance.now();
  }


  function release(){
    if(state!=='swing' || roundTime<P.RELEASE_DELAY) return;
    const p=P.points(pend), r=P.releaseState(pend);
    projectile={x:r.x,y:r.y,vx:r.vx,vy:r.vy,t:0,crossed:false,near:false,releaseX:r.x,releaseY:r.y};
    upper={theta:pend[0],omega:pend[2]};
    state='flight';
    ballTrail=[[projectile.x,projectile.y]];
    cutPulse=1;
    tapHint.classList.add('hidden');
    updateAutoButton();
    soundCut();
    burst(p.x1,p.y1,5,.24);
  }

  function succeed(xCross){
    if(state!=='flight') return;
    const dx=Math.abs(xCross-target.x);
    const perfect=dx<target.halfWidth*.19;
    state='success';
    updateAutoButton();
    score++;
    round++;
    if(perfect) perfectStreak++; else perfectStreak=0;
    if(perfectStreak>maxPerfectStreak) maxPerfectStreak=perfectStreak;
    scoreEl.textContent=String(score);
    basketPulse=1;flash=.5;
    updateProgressUI();
    burst(target.x,target.y,perfect?18:11,perfect?.72:.45);
    soundHit(perfect);
    if(perfect){
      perfectEl.textContent=perfectStreak>1?`Perfect ×${perfectStreak}`:'Perfect';
      perfectEl.classList.add('show');
      setTimeout(()=>perfectEl.classList.remove('show'),430);
    }
    setTimeout(()=>{ if(state==='success') beginRound(); },perfect?720:610);
  }

  function fail(near=false){
    if(state==='dead' || state==='success') return;
    if(projectile && Number.isFinite(projectile.missX) && Math.abs(projectile.missX)<4.2){
      const g={x:projectile.missX,y:target.y};
      missGhosts.set(ghostKey(),g);
      currentGhost=g;
    }else{
    }
    state='dead';
    updateAutoButton();
    perfectStreak=0;
    lives=Math.max(0,lives-1);
    updateLives();
    if(near){ basketShake=1;if(!projectile || !projectile.nearSound) soundRim(); }
    else soundMiss();

    const delay=near?650:480;
    setTimeout(()=>{
      if(lives>0){
        beginRound();
        return;
      }
      const records=storeRecords(score);
      finalScore.textContent=String(score);
      resultTitle.textContent=resultTitleFor(score,maxPerfectStreak);
      resultPhase.textContent=`${phaseFor(score).name} · ${phaseFor(score).tag}`;
      const lines=[];
      lines.push(`本地最高 ${records.best}`);
      lines.push(`同 seed 最高 ${records.seedBest}`);
      if(maxPerfectStreak>0) lines.push(`最长 Perfect ×${maxPerfectStreak}`);
      if(records.isNewBest) lines.push('刷新本地最高');
      else if(records.isNewSeedBest) lines.push('刷新该 seed 最高');
      recordSummary.innerHTML=lines.join('<br>');
      seedLabel.textContent=`SEED ${gameSeed>>>0}${isTodaySeed()?' · 今日挑战':''}`;
      updateStartSummary();
      state='gameover';
      updateAutoButton();
      hud.classList.add('hidden');
      gameOver.classList.add('visible');
    },delay);
  }

  function assistTimeScale(){
    if(state!=='swing' || !target || score>=10 || !target.assistWindows || !target.assistWindows.length) return 1;
    const minScale=score<=2?.70:score<=5?.77:.85;
    const feather=score<=2?.24:score<=5?.20:.16;
    let influence=0;
    for(const w of target.assistWindows){
      let d=0;
      if(roundTime<w.start) d=w.start-roundTime;
      else if(roundTime>w.end) d=roundTime-w.end;
      else d=0;
      if(d<feather){
        const u=1-d/feather;
        influence=Math.max(influence,u*u*(3-2*u));
      }
    }
    return 1-(1-minScale)*influence;
  }

  function physicsStep(){
    if(state==='swing'){
      pend=P.rk4(pend,P.DT);roundTime+=P.DT;
      const pts=P.points(pend);
      pendTrail.push([pts.x2,pts.y2]);
      if(pendTrail.length>MAX_PEND_TRAIL) pendTrail.shift();
      if(autoPlay && autoReleaseAt!==null && roundTime>=autoReleaseAt){
        release();
      }
    }else if(state==='flight'){
      if(upper){
        upper.omega+=(-P.G*Math.sin(upper.theta))*P.DT;
        upper.theta+=upper.omega*P.DT;
      }
      const b=projectile;
      const oldX=b.x,oldY=b.y;
      b.vy+=P.G*P.DT;
      b.x+=b.vx*P.DT;
      b.y+=b.vy*P.DT;
      b.t+=P.DT;
      ballTrail.push([b.x,b.y]);
      if(ballTrail.length>MAX_BALL_TRAIL) ballTrail.shift();

      if(!b.crossed && oldY<target.y && b.y>=target.y && b.vy>0){
        const q=(target.y-oldY)/(b.y-oldY||1);
        const xCross=oldX+(b.x-oldX)*q;
        const dx=Math.abs(xCross-target.x);
        b.crossed=true;
        const earlyLip=score<=5?.10:score<=9?.06:0;
        if(dx<=target.hitHalfWidth+earlyLip){
          b.x=xCross;b.y=target.y+.12;
          succeed(xCross);
          return;
        }
        b.missX=xCross;
        if(dx<=target.hitHalfWidth+earlyLip+.18){
          b.near=true;
          basketShake=1;
          const dir=xCross<target.x?-1:1;
          b.y=target.y-.015;
          b.vy=-Math.abs(b.vy)*.34;
          b.vx+=dir*.34;
          soundRim();
          b.nearSound=true;
        }
      }
      if(b.t>3.15 || b.y>target.y+1.7 || Math.abs(b.x)>4.5){
        fail(b.near);
      }
    }

    for(const p of particles){
      p.life-=P.DT;
      p.vy+=1.3*P.DT;
      p.x+=p.vx*P.DT;p.y+=p.vy*P.DT;
    }
    particles=particles.filter(p=>p.life>0);
  }

  function burst(x,y,n,power){
    const seed=P.hash(gameSeed,round*97+n);
    let s=seed;
    function rnd(){s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;}
    for(let i=0;i<n;i++){
      const a=rnd()*Math.PI*2,sp=power*(.35+.75*rnd());
      particles.push({x,y,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp,life:.35+.35*rnd(),max:.7,size:.012+.022*rnd(),tone:rnd(),spin:rnd()*Math.PI*2});
    }
  }

  function rebuildAmbient(){
    ambientStars=[];ambientDust=[];
    let seed=P.hash(0x5f3759df,((Math.floor(W)*73856093)^(Math.floor(H)*19349663))>>>0);
    function rnd(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
    const starCount=Math.max(38,Math.min(88,Math.round((W*H)/16000)));
    for(let i=0;i<starCount;i++){
      ambientStars.push({
        x:rnd(),y:rnd()*.78,
        r:.35+rnd()*1.15,
        a:.045+rnd()*.16,
        phase:rnd()*Math.PI*2,
        speed:.35+rnd()*.9,
        cool:rnd()
      });
    }
    for(let i=0;i<18;i++){
      ambientDust.push({
        x:.08+rnd()*.84,y:.10+rnd()*.72,
        rx:22+rnd()*72,ry:10+rnd()*42,
        a:.006+rnd()*.016,
        phase:rnd()*Math.PI*2
      });
    }
  }

  function phaseIndex(){
    if(score>=22) return 4;
    if(score>=14) return 3;
    if(score>=8) return 2;
    if(score>=4) return 1;
    return 0;
  }

  function phaseProgress(){
    const phase=phaseFor(score);
    const next=nextPhaseFor(score);
    if(!next) return 1;
    return clamp((score-phase.min)/(next.min-phase.min),0,1);
  }

  function drawSymmetricStrand(y0,y1,spread,bend,alpha,width,warm=0){
    const ax=pivotX, midY=(y0+y1)*0.5;
    const leftX=ax-spread, rightX=ax+spread;
    const cpLift=(y1-y0)*bend;
    ctx.lineWidth=width;
    ctx.strokeStyle=warm
      ? `rgba(255,223,188,${alpha})`
      : `rgba(201,230,255,${alpha})`;
    ctx.beginPath();
    ctx.moveTo(ax,y0);
    ctx.bezierCurveTo(ax-spread*0.18,y0+cpLift*0.16,leftX,midY-cpLift*0.22,ax,y1);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ax,y0);
    ctx.bezierCurveTo(ax+spread*0.18,y0+cpLift*0.16,rightX,midY-cpLift*0.22,ax,y1);
    ctx.stroke();
  }

  function drawPhaseField(){
    const idx=phaseIndex();
    const prog=phaseProgress();
    const targetY=target ? worldToScreen(target.x,target.y)[1] : H*0.72;
    const topY=pivotY+scale*0.26;
    const lowerY=targetY-scale*0.06;
    const bottomY=targetY+scale*0.28;
    ctx.save();
    ctx.globalCompositeOperation='screen';
    ctx.lineCap='round';
    ctx.lineJoin='round';

    if(idx>=1){
      for(let i=0;i<2;i++){
        const spread=scale*(0.30 + i*0.16 + prog*0.05);
        drawSymmetricStrand(topY+scale*(0.10+i*0.12), lowerY-scale*(0.20-i*0.05), spread, .72, .028 + i*.012 + prog*.012, .7);
      }
    }

    if(idx>=2){
      for(let i=0;i<3;i++){
        const spread=scale*(0.56 + i*0.24 + prog*0.10);
        const yStart=topY+scale*(0.04+i*0.08);
        const yEnd=lowerY+scale*(0.02+i*0.05);
        drawSymmetricStrand(yStart,yEnd,spread,.92,.040 + i*.012 + prog*.016,.95);
      }
      const veil=ctx.createLinearGradient(pivotX,topY,pivotX,bottomY);
      veil.addColorStop(0,`rgba(118,186,238,${.00})`);
      veil.addColorStop(.48,`rgba(118,186,238,${.018 + prog*.018})`);
      veil.addColorStop(1,'rgba(118,186,238,0)');
      ctx.fillStyle=veil;
      ctx.fillRect(pivotX-scale*1.55,topY,scale*3.1,bottomY-topY);
    }

    if(idx>=3){
      const axisGlow=ctx.createLinearGradient(pivotX,topY,pivotX,bottomY);
      axisGlow.addColorStop(0,'rgba(0,0,0,0)');
      axisGlow.addColorStop(.30,`rgba(176,223,255,${.020 + prog*.018})`);
      axisGlow.addColorStop(.82,`rgba(255,212,168,${.034 + prog*.022})`);
      axisGlow.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=axisGlow;
      ctx.fillRect(pivotX-scale*.16,topY-6,scale*.32,bottomY-topY+14);
      for(let i=0;i<2;i++){
        drawSymmetricStrand(topY+scale*(0.02+i*0.10), bottomY-scale*(0.08-i*0.02), scale*(1.10+i*0.28), 1.12, .040 + i*.015 + prog*.018, 1.05, i===1?1:0);
      }
    }

    if(idx>=4){
      for(let i=0;i<3;i++){
        drawSymmetricStrand(topY-scale*(0.02+i*0.02), bottomY+scale*(0.04+i*0.05), scale*(1.42+i*0.30), 1.22, .046 + i*.015, 1.1, i>0?1:0);
      }
      const bowlMist=ctx.createRadialGradient(pivotX,targetY+scale*.20,0,pivotX,targetY+scale*.20,scale*2.2);
      bowlMist.addColorStop(0,`rgba(255,213,170,${.050 + prog*.020})`);
      bowlMist.addColorStop(.35,`rgba(174,214,247,${.022 + prog*.014})`);
      bowlMist.addColorStop(1,'rgba(174,214,247,0)');
      ctx.fillStyle=bowlMist;
      ctx.beginPath();ctx.ellipse(pivotX,targetY+scale*.18,scale*1.95,scale*.78,0,0,Math.PI*2);ctx.fill();
    }

    ctx.restore();
  }


  function drawBackground(){
    ctx.clearRect(0,0,W,H);
    const now=performance.now()*.001;
    const growth=clamp(score/22,0,1);

    const sky=ctx.createLinearGradient(0,0,0,H);
    sky.addColorStop(0,'#06101c');
    sky.addColorStop(.46,'#030810');
    sky.addColorStop(1,'#010307');
    ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);

    const halo=ctx.createRadialGradient(pivotX,pivotY+scale*.48,0,pivotX,pivotY+scale*.48,Math.max(W,H)*.60);
    halo.addColorStop(0,`rgba(63,104,148,${.115 + growth*.04})`);
    halo.addColorStop(.25,`rgba(26,55,88,${.075 + growth*.025})`);
    halo.addColorStop(.61,'rgba(5,13,24,.018)');
    halo.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=halo;ctx.fillRect(0,0,W,H);

    for(const s of ambientStars){
      const tw=.62+.38*Math.sin(now*s.speed+s.phase);
      const x=s.x*W,y=s.y*H;
      const a=s.a*tw*(.9 + growth*.7);
      ctx.fillStyle=s.cool>.55?`rgba(194,225,255,${a})`:`rgba(232,240,248,${a*.72})`;
      ctx.beginPath();ctx.arc(x,y,s.r,0,Math.PI*2);ctx.fill();
    }

    ctx.save();
    ctx.globalCompositeOperation='screen';
    for(const d of ambientDust){
      const drift=Math.sin(now*.08+d.phase)*5;
      const g=ctx.createRadialGradient(d.x*W+drift,d.y*H,0,d.x*W+drift,d.y*H,d.rx);
      g.addColorStop(0,`rgba(112,176,227,${d.a*(1+growth*.45)})`);g.addColorStop(1,'rgba(112,176,227,0)');
      ctx.save();ctx.translate(d.x*W+drift,d.y*H);ctx.scale(1,d.ry/d.rx);ctx.translate(-(d.x*W+drift),-d.y*H);
      ctx.fillStyle=g;ctx.beginPath();ctx.arc(d.x*W+drift,d.y*H,d.rx,0,Math.PI*2);ctx.fill();ctx.restore();
    }
    ctx.restore();

    drawPhaseField();

    const phaseGlow=ctx.createRadialGradient(W*.5,H*.22,0,W*.5,H*.22,Math.max(W,H)*.32);
    phaseGlow.addColorStop(0,`rgba(148,206,255,${.015 + growth*.05})`);
    phaseGlow.addColorStop(1,'rgba(148,206,255,0)');
    ctx.fillStyle=phaseGlow;ctx.fillRect(0,0,W,H);

    const axis=ctx.createLinearGradient(0,pivotY-14,0,pivotY+scale*3.9);
    axis.addColorStop(0,'rgba(189,224,255,.00)');
    axis.addColorStop(.14,`rgba(189,224,255,${.026 + growth*.01})`);
    axis.addColorStop(.70,'rgba(189,224,255,.010)');
    axis.addColorStop(1,'rgba(189,224,255,0)');
    ctx.fillStyle=axis;ctx.fillRect(pivotX-.5,pivotY-14,1,pivotY+scale*3.9-(pivotY-14));

    if(target && state!=='title'){
      const c=worldToScreen(target.x,target.y);
      const mist=ctx.createRadialGradient(c[0],c[1]+18,0,c[0],c[1]+18,Math.max(115,target.halfWidth*scale*2.5));
      mist.addColorStop(0,`rgba(242,194,135,${.035 + growth*.02})`);
      mist.addColorStop(.38,`rgba(158,190,215,${.020 + growth*.02})`);
      mist.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=mist;ctx.fillRect(0,Math.max(0,c[1]-90),W,180);
    }

    const vignette=ctx.createRadialGradient(W*.5,H*.46,Math.min(W,H)*.18,W*.5,H*.46,Math.max(W,H)*.72);
    vignette.addColorStop(.48,'rgba(0,0,0,0)');
    vignette.addColorStop(.78,'rgba(0,2,7,.12)');
    vignette.addColorStop(1,'rgba(0,1,4,.52)');
    ctx.fillStyle=vignette;ctx.fillRect(0,0,W,H);
  }

  function drawTrail(arr,baseAlpha=.42,width=1.25){
    if(arr.length<2) return;
    ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
    ctx.globalCompositeOperation='screen';
    for(let pass=0;pass<2;pass++){
      ctx.lineWidth=width*(pass?2.3:5.2);
      for(let i=1;i<arr.length;i++){
        const a=worldToScreen(arr[i-1][0],arr[i-1][1]);
        const b=worldToScreen(arr[i][0],arr[i][1]);
        const u=i/(arr.length-1),fade=Math.pow(u,2.35);
        const alpha=baseAlpha*fade*(pass?.12:.035);
        ctx.strokeStyle=`rgba(119,199,255,${alpha})`;
        ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
      }
    }
    ctx.lineWidth=width;
    for(let i=1;i<arr.length;i++){
      const a=worldToScreen(arr[i-1][0],arr[i-1][1]);
      const b=worldToScreen(arr[i][0],arr[i][1]);
      const u=i/(arr.length-1),fade=Math.pow(u,2.05);
      ctx.strokeStyle=`rgba(202,232,255,${.012+baseAlpha*fade})`;
      ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
    }
    ctx.restore();
  }

  function drawGhost(){
    if(!currentGhost || !target) return;
    const s=worldToScreen(currentGhost.x,currentGhost.y);
    if(s[0]<-14 || s[0]>W+14) return;
    ctx.save();ctx.globalCompositeOperation='screen';
    const g=ctx.createRadialGradient(s[0],s[1],1,s[0],s[1],12);
    g.addColorStop(0,'rgba(212,234,255,.07)');g.addColorStop(1,'rgba(212,234,255,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(s[0],s[1],12,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle='rgba(222,239,255,.16)';ctx.lineWidth=.8;
    ctx.beginPath();ctx.arc(s[0],s[1]+1.5,3.4,0,Math.PI*2);ctx.stroke();
    ctx.restore();
  }

  function drawBasket(){
    if(!target) return;
    basketPulse*=.91;basketShake*=.86;
    const shake=Math.sin(performance.now()*.09)*basketShake*4;
    const c=worldToScreen(target.x,target.y);
    const hw=target.halfWidth*scale;
    const depth=Math.min(24,hw*.56);
    const bodyH=depth*1.36;
    ctx.save();ctx.translate(shake,0);ctx.lineCap='round';ctx.lineJoin='round';ctx.globalCompositeOperation='screen';

    const field=ctx.createRadialGradient(c[0],c[1]+bodyH*.78,0,c[0],c[1]+bodyH*.78,hw*1.55);
    field.addColorStop(0,`rgba(255,211,157,${.038+.085*basketPulse})`);
    field.addColorStop(.46,`rgba(173,214,241,${.024+.040*basketPulse})`);
    field.addColorStop(1,'rgba(128,190,230,0)');
    ctx.fillStyle=field;
    ctx.beginPath();ctx.ellipse(c[0],c[1]+bodyH*.82,hw*1.44,bodyH*1.25,0,0,Math.PI*2);ctx.fill();

    ctx.shadowBlur=18+24*basketPulse;
    ctx.shadowColor=`rgba(158,213,255,${.16+.28*basketPulse})`;
    const rim=ctx.createLinearGradient(c[0]-hw,c[1],c[0]+hw,c[1]);
    rim.addColorStop(0,`rgba(182,220,244,${.34+.18*basketPulse})`);
    rim.addColorStop(.50,`rgba(255,228,196,${.76+.22*basketPulse})`);
    rim.addColorStop(1,`rgba(182,220,244,${.34+.18*basketPulse})`);
    ctx.strokeStyle=rim;ctx.lineWidth=1.35;
    ctx.beginPath();
    ctx.moveTo(c[0]-hw,c[1]);
    ctx.quadraticCurveTo(c[0]-hw*.72,c[1]+bodyH*.98,c[0],c[1]+bodyH*1.12);
    ctx.quadraticCurveTo(c[0]+hw*.72,c[1]+bodyH*.98,c[0]+hw,c[1]);
    ctx.stroke();

    ctx.shadowBlur=0;
    ctx.restore();
  }

  function drawRod(x1,y1,x2,y2,alpha=1,strong=false){
    ctx.save();ctx.lineCap='round';ctx.globalCompositeOperation='screen';
    ctx.strokeStyle=`rgba(95,172,224,${.035*alpha})`;ctx.lineWidth=strong?5.5:5;
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
    const g=ctx.createLinearGradient(x1,y1,x2,y2);
    g.addColorStop(0,`rgba(143,190,222,${.24*alpha})`);
    g.addColorStop(.50,`rgba(230,241,250,${(strong?.43:.32)*alpha})`);
    g.addColorStop(1,`rgba(154,206,240,${.25*alpha})`);
    ctx.strokeStyle=g;ctx.lineWidth=strong?1.25:1.05;
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
    ctx.restore();
  }

  function drawOrb(x,y,r,alpha=1,glow=14,warm=0){
    ctx.save();ctx.globalCompositeOperation='screen';
    const halo=ctx.createRadialGradient(x,y,0,x,y,Math.max(12,glow*1.15));
    halo.addColorStop(0,`rgba(${warm?255:170},${warm?224:219},255,${.13*alpha})`);
    halo.addColorStop(.38,`rgba(122,195,246,${.055*alpha})`);halo.addColorStop(1,'rgba(90,170,230,0)');
    ctx.fillStyle=halo;ctx.beginPath();ctx.arc(x,y,Math.max(12,glow*1.15),0,Math.PI*2);ctx.fill();

    const core=ctx.createRadialGradient(x-r*.34,y-r*.38,r*.08,x,y,r*1.08);
    core.addColorStop(0,`rgba(255,255,255,${.98*alpha})`);
    core.addColorStop(.30,`rgba(228,244,255,${.92*alpha})`);
    core.addColorStop(.68,`rgba(151,211,250,${.78*alpha})`);
    core.addColorStop(1,`rgba(88,157,210,${.42*alpha})`);
    ctx.fillStyle=core;ctx.shadowBlur=glow;ctx.shadowColor=`rgba(156,216,255,${.52*alpha})`;
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    ctx.shadowBlur=0;
    ctx.strokeStyle=`rgba(244,251,255,${.32*alpha})`;ctx.lineWidth=.55;
    ctx.beginPath();ctx.arc(x,y,r+.35,0,Math.PI*2);ctx.stroke();
    ctx.restore();
  }

  function drawPendulum(){
    let p1,p2;
    if(state==='swing' || (state==='dead' && !projectile)){
      const p=P.points(pend);p1=[p.x1,p.y1];p2=[p.x2,p.y2];
      drawTrail(pendTrail,.44,Math.max(.9,scale*.011));
    }else if(upper){
      p1=[Math.sin(upper.theta),Math.cos(upper.theta)];p2=null;
    }else return;
    const pivot=worldToScreen(0,0),a=worldToScreen(p1[0],p1[1]);
    ctx.save();
    drawRod(pivot[0],pivot[1],a[0],a[1],.80,false);
    if(p2){
      const b=worldToScreen(p2[0],p2[1]);
      drawRod(a[0],a[1],b[0],b[1],1,true);
      drawOrb(b[0],b[1],4.25,.98,18,0);
    }
    drawOrb(pivot[0],pivot[1],2.35,.44,7,0);
    drawOrb(a[0],a[1],3.05,.66,10,0);
    if(cutPulse>0){
      cutPulse*=.90;
      ctx.globalCompositeOperation='screen';ctx.strokeStyle=`rgba(224,244,255,${cutPulse*.55})`;ctx.lineWidth=.8;
      ctx.shadowBlur=8;ctx.shadowColor='rgba(145,215,255,.30)';
      ctx.beginPath();ctx.arc(a[0],a[1],7+17*(1-cutPulse),0,Math.PI*2);ctx.stroke();
    }
    ctx.restore();
  }

  function drawProjectile(){
    if(!projectile) return;
    drawTrail(ballTrail,.62,Math.max(1.05,scale*.012));
    const b=worldToScreen(projectile.x,projectile.y);
    drawOrb(b[0],b[1],4.45,.99,22,0);
  }

  function drawParticles(){
    ctx.save();ctx.globalCompositeOperation='screen';
    for(const p of particles){
      const s=worldToScreen(p.x,p.y),a=Math.max(0,p.life/p.max),r=Math.max(.75,p.size*scale);
      const warm=p.tone>.67;
      ctx.fillStyle=warm?`rgba(255,222,180,${a*.52})`:`rgba(197,231,255,${a*.60})`;
      ctx.shadowBlur=warm?7:9;ctx.shadowColor=warm?'rgba(255,197,133,.28)':'rgba(133,207,255,.30)';
      ctx.beginPath();ctx.arc(s[0],s[1],r,0,Math.PI*2);ctx.fill();
      if(r>1.35 && a>.28){
        ctx.strokeStyle=warm?`rgba(255,235,207,${a*.20})`:`rgba(226,244,255,${a*.22})`;
        ctx.lineWidth=.55;ctx.beginPath();ctx.moveTo(s[0]-p.vx*scale*.035,s[1]-p.vy*scale*.035);ctx.lineTo(s[0],s[1]);ctx.stroke();
      }
    }
    ctx.restore();
  }

  function draw(){
    drawBackground();
    if(state==='title') return;
    drawBasket();
    drawGhost();
    drawPendulum();
    if(state==='flight' || state==='success' || state==='dead') drawProjectile();
    drawParticles();
    if(flash>0){
      flash*=.88;
      const g=ctx.createRadialGradient(W*.5,H*.48,0,W*.5,H*.48,Math.max(W,H)*.65);
      g.addColorStop(0,`rgba(224,243,255,${flash*.11})`);g.addColorStop(.45,`rgba(164,214,250,${flash*.035})`);g.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
    }
  }

  function frame(ts){
    const elapsed=Math.min(.05,(ts-lastTs)/1000||0);lastTs=ts;
    if(state==='swing' || state==='flight'){
      acc+=elapsed*(state==='swing'?assistTimeScale():1);
      let guard=0;
      while(acc>=P.DT && guard++<10){physicsStep();acc-=P.DT;}
    }else if(particles.length){
      acc+=elapsed;let guard=0;
      while(acc>=P.DT && guard++<10){physicsStep();acc-=P.DT;}
    }
    draw();
    updateAudio();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function ensureAudio(){
    if(!audioCtx){
      const AC=window.AudioContext||window.webkitAudioContext;
      if(AC) audioCtx=new AC();
    }
    if(audioCtx&&audioCtx.state==='suspended') audioCtx.resume();
    if(audioCtx && !audioReady){
      setupAudioScene();
    }
  }

  function createNoiseBuffer(seconds=2){
    const length=Math.max(1,Math.floor(audioCtx.sampleRate*seconds));
    const buffer=audioCtx.createBuffer(1,length,audioCtx.sampleRate);
    const data=buffer.getChannelData(0);
    let last=0;
    for(let i=0;i<length;i++){
      const white=Math.random()*2-1;
      last=(last + (0.02*white))/1.02;
      data[i]=last*3.5;
    }
    return buffer;
  }

  function setupAudioScene(){
    if(!audioCtx || audioReady) return;
    const master=audioCtx.createGain();
    const ambient=audioCtx.createGain();
    const fx=audioCtx.createGain();
    master.gain.value=0.0001;
    ambient.gain.value=1;
    fx.gain.value=1;
    ambient.connect(master);
    fx.connect(master);
    master.connect(audioCtx.destination);

    const windSrc=audioCtx.createBufferSource();
    windSrc.buffer=createNoiseBuffer(2.5);
    windSrc.loop=true;
    const windBand=audioCtx.createBiquadFilter();
    windBand.type='bandpass';
    windBand.frequency.value=650;
    windBand.Q.value=.4;
    const windLP=audioCtx.createBiquadFilter();
    windLP.type='lowpass';
    windLP.frequency.value=1800;
    const windGain=audioCtx.createGain();
    windGain.gain.value=0.0001;
    windSrc.connect(windBand); windBand.connect(windLP); windLP.connect(windGain); windGain.connect(ambient);
    windSrc.start();

    function mkOsc(type,freq,detune=0){
      const osc=audioCtx.createOscillator();
      const gain=audioCtx.createGain();
      osc.type=type;
      osc.frequency.value=freq;
      osc.detune.value=detune;
      gain.gain.value=0.0001;
      osc.connect(gain).connect(ambient);
      osc.start();
      return {osc,gain};
    }

    const sub=mkOsc('sine',110,.8);
    const pad1=mkOsc('sine',164.81,-1.5);
    const pad2=mkOsc('sine',220,1.2);
    const pad3=mkOsc('triangle',293.66,-.6);
    const pad4=mkOsc('sine',392,.4);

    audioNodes={master,ambient,fx,windGain,windBand,windLP,sub,pad1,pad2,pad3,pad4};
    audioReady=true;
    nextSparkleAt=(audioCtx.currentTime||0)+2.2;
    updateSoundUI();
  }

  function setNodeGain(node,target,time=.55){
    if(!audioCtx || !node || !node.gain) return;
    const now=audioCtx.currentTime;
    const current=Math.max(0.0001,node.gain.value || 0.0001);
    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(current,now);
    node.gain.exponentialRampToValueAtTime(Math.max(0.0001,target),now+time);
  }

  function softBell(freq,gain=.012,dur=1.1,delay=0){
    ensureAudio(); if(!audioCtx || !audioReady || !audioEnabled) return;
    const t=audioCtx.currentTime+delay;
    const osc1=audioCtx.createOscillator();
    const osc2=audioCtx.createOscillator();
    const g=audioCtx.createGain();
    const lp=audioCtx.createBiquadFilter();
    osc1.type='sine'; osc2.type='triangle';
    osc1.frequency.setValueAtTime(freq,t);
    osc2.frequency.setValueAtTime(freq*2.01,t);
    lp.type='lowpass'; lp.frequency.setValueAtTime(2200,t);
    g.gain.setValueAtTime(0.0001,t);
    g.gain.exponentialRampToValueAtTime(gain,t+.02);
    g.gain.exponentialRampToValueAtTime(gain*.35,t+.16);
    g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
    osc1.connect(g); osc2.connect(g); g.connect(lp).connect(audioNodes.fx);
    osc1.start(t); osc2.start(t);
    osc1.stop(t+dur+.04); osc2.stop(t+dur+.04);
  }

  function airyTone(freqFrom,freqTo,dur=.22,gain=.010,delay=0){
    ensureAudio(); if(!audioCtx || !audioReady || !audioEnabled) return;
    const t=audioCtx.currentTime+delay;
    const osc=audioCtx.createOscillator();
    const g=audioCtx.createGain();
    const lp=audioCtx.createBiquadFilter();
    osc.type='sine';
    osc.frequency.setValueAtTime(freqFrom,t);
    osc.frequency.exponentialRampToValueAtTime(freqTo,t+dur);
    lp.type='lowpass'; lp.frequency.value=1200;
    g.gain.setValueAtTime(0.0001,t);
    g.gain.exponentialRampToValueAtTime(gain,t+.015);
    g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
    osc.connect(g).connect(lp).connect(audioNodes.fx);
    osc.start(t); osc.stop(t+dur+.04);
  }

  function updateAudio(){
    if(!audioCtx || !audioReady || !audioNodes) return;
    const now=audioCtx.currentTime;
    const phaseIdx=(score>=22)?4:(score>=14)?3:(score>=8)?2:(score>=4)?1:0;
    const phaseProg=phaseProgress();
    const sceneFactor=state==='title'?0:(state==='gameover'?.65:1);
    const enabledFactor=audioEnabled?1:0;
    const masterTarget=(enabledFactor && sceneFactor>0)?0.40*sceneFactor:0.0001;
    const windLevels=[0.0035,0.0055,0.0075,0.0095,0.0115];
    const subLevels=[0.0001,0.0024,0.0046,0.0063,0.0078];
    const pad1Levels=[0.0001,0.0018,0.0038,0.0058,0.0070];
    const pad2Levels=[0.0001,0.0001,0.0022,0.0044,0.0058];
    const pad3Levels=[0.0001,0.0001,0.0001,0.0029,0.0044];
    const pad4Levels=[0.0001,0.0001,0.0001,0.0016,0.0030];
    const flutter=.88 + .12*Math.sin(now*.17);
    const swell=.90 + .10*Math.sin(now*.11+1.3);
    const glow=.90 + .10*Math.sin(now*.07+2.4);

    setNodeGain(audioNodes.master, masterTarget, .6);
    // Direct automation on stored nodes
    setNodeGain(audioNodes.windGain, windLevels[phaseIdx]*(0.95+phaseProg*.22)*enabledFactor*sceneFactor, .8);
    setNodeGain(audioNodes.sub.gain, subLevels[phaseIdx]*flutter*enabledFactor*sceneFactor, .9);
    setNodeGain(audioNodes.pad1.gain, pad1Levels[phaseIdx]*swell*enabledFactor*sceneFactor, .9);
    setNodeGain(audioNodes.pad2.gain, pad2Levels[phaseIdx]*(0.92+.12*Math.sin(now*.13+.6))*enabledFactor*sceneFactor, .95);
    setNodeGain(audioNodes.pad3.gain, pad3Levels[phaseIdx]*glow*enabledFactor*sceneFactor, 1.0);
    setNodeGain(audioNodes.pad4.gain, pad4Levels[phaseIdx]*(0.90+.10*Math.sin(now*.09+2.1))*enabledFactor*sceneFactor, 1.0);

    if(audioEnabled && sceneFactor>0 && now>=nextSparkleAt && phaseIdx>=1){
      const palette=[329.63,392,440,493.88,523.25,587.33];
      const idx=Math.min(palette.length-1,phaseIdx + Math.floor(Math.random()*2));
      softBell(palette[idx], 0.005 + phaseIdx*0.0015, .95 + phaseIdx*0.08);
      nextSparkleAt=now + [9.5,7.5,6.2,5.2,4.4][phaseIdx] + Math.random()*[2.0,1.8,1.4,1.2,1.0][phaseIdx];
    }
  }

  function soundCut(){ airyTone(242,198,.10,.0035); }
  function soundHit(perfect){
    softBell(perfect?659.25:523.25, perfect?.0125:.0095, perfect?1.45:1.10);
    softBell(perfect?987.77:783.99, perfect?.0068:.0048, perfect?1.30:.90, .06);
  }
  function soundRim(){ softBell(392,.0056,.62); }
  function soundMiss(){ airyTone(246.94,174.61,.22,.0052); }


  seedToggle.addEventListener('click',(e)=>{
    e.stopPropagation();
    showSeedEditor();
  });
  seedForm.addEventListener('submit',(e)=>{
    e.preventDefault();e.stopPropagation();
    setSeedFromInput();
    hideSeedEditor();
    seedToggle.focus({preventScroll:true});
  });
  seedInput.addEventListener('keydown',(e)=>{
    if(e.key==='Escape'){
      e.preventDefault();updateSeedUI();hideSeedEditor();seedToggle.focus({preventScroll:true});
    }
  });
  seedInput.addEventListener('pointerdown',(e)=>e.stopPropagation());

  soundBtn.addEventListener('click',()=>{
    audioEnabled=!audioEnabled;
    safeSet(AUDIO_PREF_KEY,audioEnabled?'on':'off');
    updateSoundUI();
    if(audioEnabled) ensureAudio();
  });

  startBtn.addEventListener('click',()=>{
    ensureAudio();
    if(!seedForm.classList.contains('hidden')) setSeedFromInput();
    resetRun(true,false);
  });
  againBtn.addEventListener('click',()=>{ ensureAudio(); resetRun(true,autoPlay); });
  newSeedBtn.addEventListener('click',()=>{ ensureAudio(); resetRun(false,autoPlay); });
  dailyBtn.addEventListener('click',()=>{ ensureAudio(); hideSeedEditor(); useTodaySeed(true); });
  dailyBtnEnd.addEventListener('click',()=>{ ensureAudio(); hideSeedEditor(); useTodaySeed(true); });
  autoBtn.addEventListener('click',()=>{
    ensureAudio();
    if(!seedForm.classList.contains('hidden')) setSeedFromInput();
    hideSeedEditor();
    resetRun(true,true);
  });
  exitAutoBtn.addEventListener('click',()=>{
    if(!autoPlay) return;
    autoPlay=false;
    autoReleaseAt=null;
    updateProgressUI();
    updateAutoButton();
    setShareHint('已退出自动，本关由你接管',1600);
  });
  canvas.addEventListener('pointerdown',()=>{ ensureAudio(); release(); });

  updateSeedUI();
  updateStartSummary();
  updateProgressUI();
  updateAutoButton();
  updateSoundUI();

  window.__letGo={
    get state(){return state;},get seed(){return gameSeed;},get score(){return score;},get lives(){return lives;},
    get target(){return target;},get targetMetrics(){return debugTarget;},get assistScale(){return assistTimeScale();},get autoReleaseAt(){return autoReleaseAt;},
    physics:P
  };
})();
