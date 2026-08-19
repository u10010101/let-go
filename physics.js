(function(root){
  'use strict';

  const DT = 1 / 120;
  const G = 5.2;
  const L1 = 1.0;
  const L2 = 1.0;
  const BASKET_Y = 4.7;
  const RELEASE_DELAY = 0.55;
  const SCAN_HORIZON = 10.0;
  const SCAN_STEP = 0.025;

  function deriv(v){
    const th1=v[0], th2=v[1], w1=v[2], w2=v[3];
    const m1=1, m2=1, l1=L1, l2=L2;
    const delta=th2-th1, cd=Math.cos(delta), sd=Math.sin(delta);
    const den1=(m1+m2)*l1-m2*l1*cd*cd;
    const den2=(l2/l1)*den1;
    const a1=(m2*l1*w1*w1*sd*cd + m2*G*Math.sin(th2)*cd + m2*l2*w2*w2*sd - (m1+m2)*G*Math.sin(th1))/den1;
    const a2=(-m2*l2*w2*w2*sd*cd + (m1+m2)*(G*Math.sin(th1)*cd-l1*w1*w1*sd-G*Math.sin(th2)))/den2;
    return [w1,w2,a1,a2];
  }

  function add(a,b,k){
    return [a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k,a[3]+b[3]*k];
  }

  function rk4(v,dt=DT){
    const k1=deriv(v);
    const k2=deriv(add(v,k1,dt*.5));
    const k3=deriv(add(v,k2,dt*.5));
    const k4=deriv(add(v,k3,dt));
    return [
      v[0]+dt*(k1[0]+2*k2[0]+2*k3[0]+k4[0])/6,
      v[1]+dt*(k1[1]+2*k2[1]+2*k3[1]+k4[1])/6,
      v[2]+dt*(k1[2]+2*k2[2]+2*k3[2]+k4[2])/6,
      v[3]+dt*(k1[3]+2*k2[3]+2*k3[3]+k4[3])/6
    ];
  }

  function points(v){
    const th1=v[0], th2=v[1];
    const x1=L1*Math.sin(th1), y1=L1*Math.cos(th1);
    const x2=x1+L2*Math.sin(th2), y2=y1+L2*Math.cos(th2);
    return {x1,y1,x2,y2};
  }

  function endpointVelocity(v){
    const th1=v[0], th2=v[1], w1=v[2], w2=v[3];
    return {
      vx:L1*Math.cos(th1)*w1 + L2*Math.cos(th2)*w2,
      vy:-L1*Math.sin(th1)*w1 - L2*Math.sin(th2)*w2
    };
  }

  function releaseState(v){
    const p=points(v), vel=endpointVelocity(v);
    return {x:p.x2,y:p.y2,vx:vel.vx,vy:vel.vy};
  }

  function landingAtY(v,targetY=BASKET_Y){
    const p=releaseState(v);
    const a=.5*G, b=p.vy, c=p.y-targetY;
    const disc=b*b-4*a*c;
    if(disc<=0) return null;
    const sq=Math.sqrt(disc);
    const t1=(-b+sq)/(2*a), t2=(-b-sq)/(2*a);
    let t=Math.max(t1,t2);
    if(t<=0) t=Math.min(t1,t2);
    if(t<=0 || !Number.isFinite(t)) return null;
    return {x:p.x+p.vx*t,t,release:p};
  }

  function lcg(x){ return (Math.imul(x>>>0,1664525)+1013904223)>>>0; }
  function hash(a,b){
    let x=(a^Math.imul((b+1)>>>0,0x9e3779b1))>>>0;
    x^=x>>>16; x=Math.imul(x,0x7feb352d)>>>0;
    x^=x>>>15; x=Math.imul(x,0x846ca68b)>>>0;
    x^=x>>>16; return x>>>0;
  }
  function rand01(state){
    state.value=lcg(state.value);
    return state.value/4294967296;
  }

  function initialState(seed,round=0){
    const r={value:hash(seed,round)};
    const a=rand01(r), b=rand01(r), c=rand01(r), d=rand01(r);
    // Expressive but readable: enough energy for reversals, not constant pinwheeling.
    return [
      0.95+1.45*a,
      -2.55+1.75*b,
      -0.55+1.10*c,
      -0.55+1.10*d
    ];
  }

  function intervalStats(mask){
    let count=0, longest=0, current=0, samples=0;
    const lengths=[];
    for(const on of mask){
      if(on){ current++; samples++; }
      else if(current){ count++; longest=Math.max(longest,current); lengths.push(current); current=0; }
    }
    if(current){ count++; longest=Math.max(longest,current); lengths.push(current); }
    lengths.sort((a,b)=>b-a);
    return {count,longest,samples,lengths};
  }

  function difficultyFor(score){
    // V1.3: the first ten points are deliberately generous. Targets are guaranteed
    // from the first 10 seconds, but the player may keep observing indefinitely.
    if(score<=0)  return {half:1.00,maxHalf:1.22,grace:.24,minWindow:1.02,idealWindow:1.28,wantIntervals:2,minReadable:.64};
    if(score<=2)  return {half:.92,maxHalf:1.16,grace:.22,minWindow:.86,idealWindow:1.10,wantIntervals:2,minReadable:.60};
    if(score<=5)  return {half:.82,maxHalf:1.08,grace:.19,minWindow:.68,idealWindow:.90,wantIntervals:2,minReadable:.56};
    if(score<=9)  return {half:.72,maxHalf:.98,grace:.16,minWindow:.52,idealWindow:.72,wantIntervals:2,minReadable:.50};
    if(score<=15) return {half:.58,maxHalf:.82,grace:.12,minWindow:.36,idealWindow:.52,wantIntervals:3,minReadable:.42};
    if(score<=24) return {half:.43,maxHalf:.64,grace:.085,minWindow:.23,idealWindow:.35,wantIntervals:3,minReadable:.32};
    return {half:.31,maxHalf:.48,grace:.06,minWindow:.13,idealWindow:.21,wantIntervals:3,minReadable:.22};
  }

  function scanLandings(state){
    let v=state.slice();
    let t=0, next=RELEASE_DELAY;
    const landings=[];
    while(t<SCAN_HORIZON){
      v=rk4(v,DT); t+=DT;
      if(t+1e-9>=next){
        const hit=landingAtY(v,BASKET_Y);
        if(hit && Number.isFinite(hit.x)) landings.push({t,x:hit.x,release:hit.release});
        next+=SCAN_STEP;
      }
    }
    return landings;
  }

  function buildCandidates(landings){
    const candidateMap=new Map();
    for(let i=0;i<landings.length;i++){
      const x=landings[i].x;
      if(x<-1.58 || x>1.58) continue;
      const q=Math.round(x*50)/50;
      candidateMap.set(q,q);
    }
    const out=[...candidateMap.values()];
    return out.length?out:[0];
  }

  function maskIntervals(mask,landings){
    const out=[];
    let start=-1;
    for(let i=0;i<=mask.length;i++){
      const on=i<mask.length && mask[i];
      if(on && start<0) start=i;
      if(!on && start>=0){
        const j=i-1;
        out.push({
          i0:start,i1:j,
          start:landings[start].t,
          end:landings[j].t,
          duration:(j-start+1)*SCAN_STEP
        });
        start=-1;
      }
    }
    return out;
  }

  function readabilityFor(center,interval,landings){
    let sum=0,n=0;
    for(let i=interval.i0;i<=interval.i1;i++){
      const s=landings[i],r=s.release;
      if(!r) continue;
      const dx=center-r.x;
      const avx=Math.abs(r.vx);
      let direction;
      if(Math.abs(dx)<.28) direction=.92;
      else if(dx*r.vx>0) direction=1;
      else direction=.16;
      const speed=Math.min(1,avx/.85);
      // A clear sideways sweep is easier to read than a nearly stationary endpoint,
      // but being almost directly above the basket is also naturally understandable.
      const obvious=Math.abs(dx)<.28 ? .90 : (.58+.42*speed);
      sum+=direction*obvious;
      n++;
    }
    return n?sum/n:0;
  }

  function evaluateCandidate(center,visualHalf,grace,landings,diff,seedSalt){
    const effectiveHalf=visualHalf+grace;
    const mask=landings.map(s=>Math.abs(s.x-center)<=effectiveHalf);
    const ints=intervalStats(mask);
    const details=maskIntervals(mask,landings);
    const frac=ints.samples/Math.max(1,mask.length);
    const longest=ints.longest*SCAN_STEP;
    const second=(ints.lengths[1]||0)*SCAN_STEP;
    let bestReadable=0;
    for(const it of details) bestReadable=Math.max(bestReadable,readabilityFor(center,it,landings));

    let cost=0;
    if(longest<diff.minWindow) cost+=(diff.minWindow-longest)*55;
    else cost+=Math.abs(longest-diff.idealWindow)*.42;

    if(ints.count<2) cost+=(2-ints.count)*1.7;
    else if(ints.count<diff.wantIntervals) cost+=(diff.wantIntervals-ints.count)*.10;

    const secondGoal=Math.min(diff.minWindow*.38,.30);
    if(second<secondGoal) cost+=(secondGoal-second)*1.6;

    // For early play, reject opportunities that only make sense to the simulator.
    // Prefer a release where the endpoint is visibly sweeping toward the basket.
    if(bestReadable<diff.minReadable) cost+=(diff.minReadable-bestReadable)*7.5;
    else cost-=(bestReadable-diff.minReadable)*.35;

    const maxFrac=diff.minWindow>.8?.60:diff.minWindow>.45?.50:diff.minWindow>.25?.40:.31;
    if(frac>maxFrac) cost+=(frac-maxFrac)*1.4;

    cost+=Math.max(0,Math.abs(center)-1.38)*.25;
    cost+=((hash(seedSalt,Math.round((center+2)*1000))%1000)/1000)*.012;
    return {center,visualHalf,effectiveHalf,frac,intervals:ints.count,longest,second,bestReadable,details,cost};
  }

  function targetFor(state,score,seedSalt=0){
    const landings=scanLandings(state);
    const candidates=buildCandidates(landings);
    const diff=difficultyFor(score);

    // Start at the intended visual size. Only widen if the future motion does not offer
    // a human-sized timing window for this seed.
    const widths=[];
    for(let h=diff.half;h<=diff.maxHalf+1e-9;h+=.04) widths.push(Math.round(h*1000)/1000);
    if(widths[widths.length-1]<diff.maxHalf-.001) widths.push(diff.maxHalf);

    let chosen=null;
    for(const visualHalf of widths){
      const ranked=candidates.map(center=>evaluateCandidate(center,visualHalf,diff.grace,landings,diff,seedSalt));
      ranked.sort((a,b)=>a.cost-b.cost);
      const best=ranked[0];
      if(!chosen || best.cost<chosen.cost) chosen=best;
      if(best.longest>=diff.minWindow && best.intervals>=2){ chosen=best; break; }
    }

    return {
      x:chosen.center,
      y:BASKET_Y,
      halfWidth:chosen.visualHalf,
      hitHalfWidth:chosen.effectiveHalf+.025,
      grace:diff.grace,
      assistWindows:chosen.details.filter(w=>w.duration>=Math.min(.16,diff.minWindow*.24)).map(w=>({start:w.start,end:w.end,duration:w.duration})),
      metrics:{
        fraction:chosen.frac,
        intervals:chosen.intervals,
        longestWindow:chosen.longest,
        secondWindow:chosen.second,
        samples:landings.length,
        requestedMinWindow:diff.minWindow,
        visualHalfWidth:chosen.visualHalf,
        hitHalfWidth:chosen.effectiveHalf+.025,
        readability:chosen.bestReadable
      }
    };
  }

  function roundSetup(seed,round,score){
    // The first few balls are curated deterministically from several physical initial states.
    // This is not aim assist: once a state is chosen, the motion and release result are exact.
    const attempts=score===0?14:score<=2?9:score<=5?7:score<=9?5:3;
    let best=null;
    for(let attempt=0;attempt<attempts;attempt++){
      const state=initialState(seed,round + attempt*100003);
      const salt=hash(hash(seed,round),attempt);
      const target=targetFor(state,score,salt);
      const m=target.metrics;
      const quality=m.longestWindow - Math.max(0,m.requestedMinWindow-m.longestWindow)*7 + Math.min(.32,m.secondWindow)*.28 + m.readability*.32;
      if(!best || quality>best.quality) best={state,target,attempt,quality};
      if(m.longestWindow>=m.requestedMinWindow && m.secondWindow>=Math.min(.24,m.requestedMinWindow*.28) && m.readability>=difficultyFor(score).minReadable){
        return {state,target,attempt};
      }
    }
    return {state:best.state,target:best.target,attempt:best.attempt};
  }

  const API={DT,G,L1,L2,BASKET_Y,RELEASE_DELAY,SCAN_HORIZON,SCAN_STEP,deriv,rk4,points,endpointVelocity,releaseState,landingAtY,initialState,targetFor,roundSetup,hash,difficultyFor,scanLandings};
  if(typeof module!=='undefined' && module.exports) module.exports=API;
  root.DP=API;
})(typeof window!=='undefined'?window:globalThis);
