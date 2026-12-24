// Shared calculations used by both the browser and the Worker.
const Brewing = (() => {
  const DEFAULT_PLAN = Object.freeze({pourCount:3,bloomWait:45,pourInterval:30});
  function validNumber(value,min,max,step=1){return Number.isFinite(value)&&value>=min&&value<=max&&Math.abs(value/step-Math.round(value/step))<1e-8}
  function dialNotation(clicks){return validNumber(clicks,1,200)?[Math.floor(clicks/100),Math.floor(clicks/10)%10,clicks%10].join('.'):''}
  function parseDial(value){
    const match=/^([0-2])\.([0-9])\.([0-9])$/.exec(String(value).trim());
    if(!match)return null;
    const clicks=Number(match[1])*100+Number(match[2])*10+Number(match[3]);
    return validNumber(clicks,1,200)?clicks:null
  }
  function planValid(p){return p&&validNumber(p.pourCount,2,6)&&validNumber(p.bloomWait,20,90,5)&&validNumber(p.pourInterval,15,90,5)}
  function makePlan(dose,ratio,plan=DEFAULT_PLAN){
    if(!validNumber(dose,5,60,.1)||!validNumber(ratio,12,20,.5)||!planValid(plan))return null;
    const water=Math.round(dose*ratio),bloom=Math.round(dose*40/15);
    const pours=[{at:0,target:bloom,add:bloom}];
    for(let i=1;i<plan.pourCount;i++){
      let target;
      if(i===plan.pourCount-1)target=water;
      else if(plan.pourCount===3)target=Math.round(water*140/225);
      else target=Math.round(bloom+(water-bloom)*i/(plan.pourCount-1));
      pours.push({at:plan.bloomWait+(i-1)*plan.pourInterval,target,add:target-pours[i-1].target});
    }
    return {water,bloom,middle:pours[1].target,pours};
  }
  return Object.freeze({DEFAULT_PLAN,validNumber,dialNotation,parseDial,planValid,makePlan});
})();
